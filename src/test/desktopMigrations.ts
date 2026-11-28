// The migrations exactly as the installed app hands them to the SQL plugin:
// read from the list in src-tauri/src/lib.rs, with versions 1 and 2 as the
// inline SQL there and the rest from migrations/. The plugin (sqlx) records
// each one in `_sqlx_migrations` with the SHA-384 of that exact text, and
// refuses a database whose recorded checksums differ, so a saved records
// file must be made from this text, not from the files alone.

// Rust turns CRLF line endings inside string literals into LF, so a Windows
// checkout of lib.rs must be read the same way.
const libRs = Object.values(
  import.meta.glob<string>('/src-tauri/src/lib.rs', { query: '?raw', import: 'default', eager: true }),
)[0].replace(/\r\n/g, '\n');

const migrationFiles = import.meta.glob<string>('/migrations/*.sql', { query: '?raw', import: 'default', eager: true });

export interface DesktopMigration {
  version: number;
  description: string;
  sql: string;
}

const ENTRY =
  /Migration\s*\{\s*version:\s*(\d+),\s*description:\s*"([^"]*)",\s*sql:\s*(?:"((?:[^"\\]|\\.)*)"|include_str!\("\.\.\/\.\.\/migrations\/([^"]+)"\)),\s*kind:\s*MigrationKind::Up,\s*\}/g;

/** Every migration in the desktop shell's list, in version order. */
export function desktopMigrations(): DesktopMigration[] {
  const found: DesktopMigration[] = [];
  for (const match of libRs.matchAll(ENTRY)) {
    const [, version, description, inline, file] = match;
    let sql: string;
    if (inline !== undefined) {
      if (inline.includes('\\')) throw new Error(`Migration ${version} in src-tauri/src/lib.rs has an escape in its SQL, which this reader does not handle.`);
      sql = inline;
    } else {
      const text = migrationFiles[`/migrations/${file}`];
      if (text === undefined) throw new Error(`src-tauri/src/lib.rs names "migrations/${file}", which does not exist.`);
      sql = text;
    }
    found.push({ version: Number(version), description, sql });
  }
  if (found.length === 0) throw new Error('No migrations were found in src-tauri/src/lib.rs.');
  return found.sort((a, b) => a.version - b.version);
}

/** The checksum sqlx stores for a migration: SHA-384 of its SQL text. */
export async function sqlxChecksum(sql: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-384', new TextEncoder().encode(sql)));
}
