//! What this build of the app knows about the database's layout: its
//! migrations, in order, as the SQL plugin applies them.

use std::collections::BTreeSet;

use sqlx::migrate::{Migration, MigrationType};

/// One migration this app knows: its version, the checksum sqlx records for
/// it in `_sqlx_migrations`, and what it does to tables, in order.
#[derive(Debug, Clone)]
pub(crate) struct KnownMigration {
    pub version: i64,
    pub checksum: Vec<u8>,
    pub changes: Vec<TableChange>,
}

/// What a migration's SQL does to a table, as far as the start-up check needs
/// to know: which tables exist afterwards.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TableChange {
    Create(String),
    Drop(String),
    Rename { from: String, to: String },
}

/// The app's migrations. Build it from the same list the SQL plugin is given,
/// so the app's schema version comes from one place.
#[derive(Debug, Clone)]
pub struct Schema {
    pub(crate) migrations: Vec<KnownMigration>,
}

impl Schema {
    /// `migrations` is each migration's version and SQL text, exactly as
    /// handed to the SQL plugin. The checksum is worked out by sqlx itself,
    /// the same way it does when it applies a migration.
    pub fn new<'a>(migrations: impl IntoIterator<Item = (i64, &'a str)>) -> Self {
        let mut list: Vec<KnownMigration> = migrations
            .into_iter()
            .map(|(version, sql)| {
                let migration = Migration::new(
                    version,
                    "".into(),
                    MigrationType::ReversibleUp,
                    sql.to_owned().into(),
                    false,
                );
                KnownMigration {
                    version,
                    checksum: migration.checksum.into_owned(),
                    changes: table_changes(sql),
                }
            })
            .collect();
        list.sort_by_key(|m| m.version);
        Schema { migrations: list }
    }

    /// The highest schema version this app knows, or 0 if it knows none.
    pub fn latest(&self) -> i64 {
        self.migrations.last().map_or(0, |m| m.version)
    }

    pub(crate) fn get(&self, version: i64) -> Option<&KnownMigration> {
        self.migrations.iter().find(|m| m.version == version)
    }

    /// Every table that exists once the migrations up to and including
    /// `version` have run: each migration's tables created, dropped and
    /// renamed, in order.
    ///
    /// The checks treat a database that lacks any of these as "not made by
    /// PIToolkit". A migration that rebuilds a table the way SQLite documents
    /// (create `x_new`, copy, drop `x`, rename `x_new` to `x`) therefore
    /// still expects `x` and not `x_new` afterwards. The test
    /// `every_table_the_check_expects_is_there_at_every_level` in tests.rs
    /// builds a database at every level and compares.
    pub(crate) fn tables_up_to(&self, version: i64) -> BTreeSet<String> {
        let mut tables = BTreeSet::new();
        for change in self.migrations.iter().filter(|m| m.version <= version).flat_map(|m| m.changes.iter()) {
            match change {
                TableChange::Create(name) => {
                    tables.insert(name.clone());
                }
                TableChange::Drop(name) => {
                    tables.remove(name);
                }
                TableChange::Rename { from, to } => {
                    if tables.remove(from) {
                        tables.insert(to.clone());
                    }
                }
            }
        }
        tables
    }
}

/// The names of the tables a migration's SQL creates, in lower case.
/// Comments are ignored; `IF NOT EXISTS` and quoted names are understood.
#[cfg(test)]
pub(crate) fn created_tables(sql: &str) -> Vec<String> {
    table_changes(sql)
        .into_iter()
        .filter_map(|change| match change {
            TableChange::Create(name) => Some(name),
            _ => None,
        })
        .collect()
}

/// The words of a migration's SQL, without comments.
fn words_of(sql: &str) -> Vec<String> {
    let without_comments: String = sql
        .lines()
        .map(|line| match line.find("--") {
            Some(at) => &line[..at],
            None => line,
        })
        .collect::<Vec<_>>()
        .join("\n");
    without_comments
        .split(|c: char| c.is_whitespace() || c == '(' || c == ';')
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

fn table_name(word: &str) -> String {
    word.trim_matches(|c| c == '"' || c == '`' || c == '[' || c == ']').to_ascii_lowercase()
}

/// What a migration's SQL does to tables, in order: `CREATE TABLE`, `DROP
/// TABLE` and `ALTER TABLE … RENAME TO …` (not a column's rename). Comments
/// are ignored; `IF [NOT] EXISTS` and quoted names are understood.
pub(crate) fn table_changes(sql: &str) -> Vec<TableChange> {
    let words = words_of(sql);
    let is = |at: usize, word: &str| words.get(at).is_some_and(|w| w.eq_ignore_ascii_case(word));
    let mut changes = Vec::new();
    let mut i = 0;
    while i + 2 < words.len() {
        if is(i, "create") && is(i + 1, "table") {
            let mut at = i + 2;
            if is(at, "if") && is(at + 1, "not") && is(at + 2, "exists") {
                at += 3;
            }
            if let Some(name) = words.get(at) {
                changes.push(TableChange::Create(table_name(name)));
            }
            i = at;
        } else if is(i, "drop") && is(i + 1, "table") {
            let mut at = i + 2;
            if is(at, "if") && is(at + 1, "exists") {
                at += 2;
            }
            if let Some(name) = words.get(at) {
                changes.push(TableChange::Drop(table_name(name)));
            }
            i = at;
        } else if is(i, "alter") && is(i + 1, "table") && is(i + 3, "rename") && is(i + 4, "to") {
            if let Some(to) = words.get(i + 5) {
                changes.push(TableChange::Rename { from: table_name(&words[i + 2]), to: table_name(to) });
            }
            i += 5;
        } else {
            i += 1;
        }
    }
    changes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_created_tables_and_ignores_comments_and_alters() {
        let sql = "-- CREATE TABLE not_this (x);\nCREATE TABLE cases (\n id INTEGER);\ncreate table IF NOT EXISTS \"Tasks\"(id);\nALTER TABLE cases ADD COLUMN y TEXT;\nCREATE INDEX i ON cases(id);";
        assert_eq!(created_tables(sql), vec!["cases".to_string(), "tasks".to_string()]);
    }

    #[test]
    fn follows_tables_dropped_and_renamed() {
        let sql = "CREATE TABLE events_new (id);\nINSERT INTO events_new SELECT * FROM events;\nDROP TABLE events;\n\
                   ALTER TABLE events_new RENAME TO \"events\";\nALTER TABLE cases RENAME COLUMN a TO b;\n\
                   ALTER TABLE cases RENAME c TO d;\nDROP TABLE IF EXISTS old_notes;";
        assert_eq!(
            table_changes(sql),
            vec![
                TableChange::Create("events_new".into()),
                TableChange::Drop("events".into()),
                TableChange::Rename { from: "events_new".into(), to: "events".into() },
                TableChange::Drop("old_notes".into()),
            ]
        );
        let schema = Schema::new([
            (1, "CREATE TABLE events (id);\nCREATE TABLE cases (id);\nCREATE TABLE old_notes (id);"),
            (2, sql),
        ]);
        let names = |v| schema.tables_up_to(v).into_iter().collect::<Vec<_>>();
        assert_eq!(names(1), vec!["cases", "events", "old_notes"]);
        assert_eq!(names(2), vec!["cases", "events"]);
    }

    #[test]
    fn checksum_is_sqlx_sha384_of_the_text() {
        let schema = Schema::new([(1, "CREATE TABLE a (x);"), (2, "CREATE TABLE b (x);")]);
        assert_eq!(schema.latest(), 2);
        assert_eq!(schema.get(1).unwrap().checksum.len(), 48);
        assert_ne!(schema.get(1).unwrap().checksum, schema.get(2).unwrap().checksum);
        assert_eq!(Schema::new(Vec::<(i64, &str)>::new()).latest(), 0);
    }
}
