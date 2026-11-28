// The shared code (the component kit, the helpers and the shared pieces) must
// never import the feature registry or a feature, directly or through another
// file. Features import the shared code, and the registry imports every
// feature; an import the other way closes a loop. A loop like that is harmless
// in `npm run dev` and in these tests, but in the built app it made a feature
// load as nothing and the window open blank (0.3.0-test.2).
//
// `node scripts/check-desktop-start.mjs` opens the built app and catches the
// effect. This test names the cause.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = join(__dirname, '..');

function sourceFiles(folder: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) found.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) found.push(path);
  }
  return found;
}

const files = sourceFiles(src);
const known = new Set(files);

/** The file an import in `from` points at, or null for a package or a non-code file. */
function resolveImport(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = join(dirname(from), specifier.split('?')[0]);
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((path) => known.has(path)) ?? null;
}

// Imports and re-exports that exist when the app runs. `import type` is erased
// by the compiler, so it cannot close a loop.
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/g;
const DYNAMIC = /import\(\s*['"]([^'"]+)['"]\s*\)/g;

const graph = new Map<string, string[]>();
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const targets = new Set<string>();
  for (const pattern of [IMPORT, DYNAMIC]) {
    for (const match of text.matchAll(pattern)) {
      const target = resolveImport(file, match[1]);
      if (target) targets.add(target);
    }
  }
  graph.set(file, [...targets]);
}

const name = (path: string): string => relative(src, path).split(sep).join('/');
const registry = join(src, 'app', 'registry.ts');
const isForbidden = (path: string): boolean => path === registry || name(path).startsWith('features/');

/** The shortest chain of imports from `start` to the registry or a feature, or null. */
function chainToForbidden(start: string): string[] | null {
  const queue: string[][] = [[start]];
  const seen = new Set([start]);
  while (queue.length > 0) {
    const chain = queue.shift()!;
    for (const next of graph.get(chain[chain.length - 1]) ?? []) {
      if (isForbidden(next)) return [...chain, next];
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push([...chain, next]);
    }
  }
  return null;
}

describe('the shared code', () => {
  it('finds the files it checks', () => {
    expect(known.has(registry)).toBe(true);
    expect(graph.get(join(src, 'ui', 'PageHeader.tsx'))).toContain(join(src, 'app', 'router.ts'));
    expect(files.filter((file) => name(file).startsWith('ui/')).length).toBeGreaterThan(5);
  });

  it.each(['ui', 'lib', 'shared'])('src/%s never reaches the feature registry or a feature', (folder) => {
    const chains = files
      .filter((file) => name(file).startsWith(`${folder}/`))
      .map(chainToForbidden)
      .filter((chain) => chain !== null)
      .map((chain) => chain.map(name).join(' -> '));
    expect(chains).toEqual([]);
  });

  it('the router and the history do not reach the registry either, because the component kit imports them', () => {
    for (const file of ['router.ts', 'history.ts']) {
      expect(chainToForbidden(join(src, 'app', file))?.map(name).join(' -> ') ?? null).toBeNull();
    }
  });

  it('the entry point loads the registry before the shell', () => {
    const main = readFileSync(join(src, 'main.tsx'), 'utf8');
    const registryAt = main.indexOf("import './app/registry';");
    const shellAt = main.indexOf("from './app/App'");
    expect(registryAt).toBeGreaterThan(-1);
    expect(shellAt).toBeGreaterThan(registryAt);
  });
});
