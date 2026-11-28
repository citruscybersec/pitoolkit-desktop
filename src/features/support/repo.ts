// What the support file reads from the database: counts and the schema
// version, never a record's contents. Case folders are read only to check
// whether they can be reached; the support file shows their drive or share.

import { getDb } from '../../lib/db';

export interface TableCount {
  table: string;
  rows: number;
}

/** Every table in the database (the schema's names, not the PI's) and how many rows it has, by name. */
export async function countRecords(): Promise<TableCount[]> {
  const db = await getDb();
  const tables = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const counts: TableCount[] = [];
  for (const { name } of tables) {
    // A table name cannot be a parameter; it comes from the schema and is quoted as an identifier.
    const [row] = await db.select<{ rows: number }>(`SELECT COUNT(*) AS rows FROM "${name.replace(/"/g, '""')}"`);
    counts.push({ table: name, rows: row?.rows ?? 0 });
  }
  return counts;
}

/**
 * The highest schema step recorded by the desktop database, or `null` where
 * none is recorded (the preview and test databases apply every step without
 * keeping a record of them).
 */
export async function schemaVersion(): Promise<number | null> {
  const db = await getDb();
  const found = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
  );
  if (found.length === 0) return null;
  const [row] = await db.select<{ version: number | null }>(
    'SELECT MAX(version) AS version FROM _sqlx_migrations WHERE success = 1',
  );
  return row?.version ?? null;
}

/** Every case's folder, for checking which can be reached. */
export async function caseFolders(): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select<{ folderPath: string }>('SELECT folder_path AS folderPath FROM cases ORDER BY id');
  return rows.map((row) => row.folderPath);
}
