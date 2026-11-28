// The browser preview's database: sql.js in memory, loaded only when the
// screens run outside the installed app. Imported dynamically from db.ts,
// and only in builds where preview is allowed, so neither sql.js nor its
// .wasm file is part of the desktop build.

import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';

import type { Db } from './db';
import { seedDemoData } from './demo';
import { createMemoryDb } from './memoryDb';

export async function openPreviewDb(): Promise<Db> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const db = createMemoryDb(SQL);
  if (new URLSearchParams(window.location.search).get('demo') === '1') {
    await seedDemoData(db);
  }
  return db;
}
