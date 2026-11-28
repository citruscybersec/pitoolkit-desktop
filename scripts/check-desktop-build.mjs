// Fails the desktop build if the browser-preview database slipped into it.
// sql.js and its .wasm file are for `npm run dev` and tests only.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? 'dist';
const markers = ['initSqlJs', 'sql-wasm', 'SqlJs'];
const problems = [];

function walk(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      walk(path);
    } else if (entry.name.endsWith('.wasm')) {
      problems.push(`${path} is a .wasm file`);
    } else if (/\.(js|mjs|html)$/.test(entry.name)) {
      const text = readFileSync(path, 'utf8');
      for (const marker of markers) {
        if (text.includes(marker)) problems.push(`${path} contains "${marker}"`);
      }
    }
  }
}

walk(root);
if (problems.length > 0) {
  console.error('The desktop build includes the preview database (sql.js):');
  for (const problem of problems) console.error(`  ${problem}`);
  console.error('Load it only behind import.meta.env.DEV, as src/lib/db.ts does.');
  process.exit(1);
}
console.log(`Checked ${root}: no preview database in the desktop build.`);
