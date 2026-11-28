//! What this build of the app knows about the database's layout: its
//! migrations, in order, as the SQL plugin applies them.

use std::collections::BTreeSet;

use sqlx::migrate::{Migration, MigrationType};

/// One migration this app knows: its version, the checksum sqlx records for
/// it in `_sqlx_migrations`, and the tables it creates.
#[derive(Debug, Clone)]
pub(crate) struct KnownMigration {
    pub version: i64,
    pub checksum: Vec<u8>,
    pub tables: Vec<String>,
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
                    tables: created_tables(sql),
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

    /// Every table the migrations up to and including `version` create.
    ///
    /// The checks treat a database that lacks any of these as "not made by
    /// PIToolkit". That assumes no migration ever drops or renames a table
    /// an earlier one created. A migration that does (for example, to
    /// rebuild a table under a new name, the usual way to change a column in
    /// SQLite) must also change this function or `created_tables` so the
    /// table is no longer expected after that migration. Otherwise every
    /// installed database fails the start-up check once it is updated. The
    /// test `every_table_a_migration_creates_is_still_there_after_all_of_them`
    /// in tests.rs fails as soon as such a migration is added.
    pub(crate) fn tables_up_to(&self, version: i64) -> BTreeSet<String> {
        self.migrations
            .iter()
            .filter(|m| m.version <= version)
            .flat_map(|m| m.tables.iter().cloned())
            .collect()
    }
}

/// The names of the tables a migration's SQL creates, in lower case.
/// Comments are ignored; `IF NOT EXISTS` and quoted names are understood.
pub(crate) fn created_tables(sql: &str) -> Vec<String> {
    let without_comments: String = sql
        .lines()
        .map(|line| match line.find("--") {
            Some(at) => &line[..at],
            None => line,
        })
        .collect::<Vec<_>>()
        .join("\n");
    let words: Vec<&str> = without_comments
        .split(|c: char| c.is_whitespace() || c == '(' || c == ';')
        .filter(|w| !w.is_empty())
        .collect();
    let mut tables = Vec::new();
    let mut i = 0;
    while i + 2 < words.len() {
        if words[i].eq_ignore_ascii_case("create") && words[i + 1].eq_ignore_ascii_case("table") {
            let mut at = i + 2;
            if at + 2 < words.len()
                && words[at].eq_ignore_ascii_case("if")
                && words[at + 1].eq_ignore_ascii_case("not")
                && words[at + 2].eq_ignore_ascii_case("exists")
            {
                at += 3;
            }
            if let Some(name) = words.get(at) {
                let name = name.trim_matches(|c| c == '"' || c == '`' || c == '[' || c == ']');
                tables.push(name.to_ascii_lowercase());
            }
            i = at;
        } else {
            i += 1;
        }
    }
    tables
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
    fn checksum_is_sqlx_sha384_of_the_text() {
        let schema = Schema::new([(1, "CREATE TABLE a (x);"), (2, "CREATE TABLE b (x);")]);
        assert_eq!(schema.latest(), 2);
        assert_eq!(schema.get(1).unwrap().checksum.len(), 48);
        assert_ne!(schema.get(1).unwrap().checksum, schema.get(2).unwrap().checksum);
        assert_eq!(Schema::new(Vec::<(i64, &str)>::new()).latest(), 0);
    }
}
