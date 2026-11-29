// The screens' contract with the shell, read from both sides: every command
// `lock.ts` invokes is registered in the shell's handler list, and every
// password command the shell defines in `records.rs` and registers is one
// `lock.ts` invokes. A name changed on one side only fails here, which the
// mocked `invoke` in the other tests could not catch.

import { describe, expect, it } from 'vitest';

const files = import.meta.glob<string>(['/src/lib/lock.ts', '/src-tauri/src/lib.rs', '/src-tauri/src/records.rs'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const lockTs = files['/src/lib/lock.ts'];
const libRs = files['/src-tauri/src/lib.rs'];
const recordsRs = files['/src-tauri/src/records.rs'];

/** The commands `lock.ts` invokes: `invoke('name'` and `invoke<T>('name'`. */
function invoked(source: string): Set<string> {
  return new Set([...source.matchAll(/\binvoke(?:<[^>]*>)?\(\s*'([a-z_]+)'/g)].map((m) => m[1]));
}

/** The commands in the shell's `generate_handler![…]`, without their module. */
function registered(source: string): Set<string> {
  const list = /generate_handler!\[([\s\S]*?)\]/.exec(source)?.[1] ?? '';
  return new Set(
    list
      .split(',')
      .map((name) => name.trim().replace(/^records::/, ''))
      .filter((name) => name !== ''),
  );
}

/** The commands `records.rs` defines (`#[tauri::command…] pub [async] fn name(`). */
function definedInRecords(source: string): Set<string> {
  return new Set([...source.matchAll(/#\[tauri::command[^\]]*\]\s*pub (?:async )?fn ([a-z_]+)\(/g)].map((m) => m[1]));
}

describe('the password contract', () => {
  it('reads both files', () => {
    expect(invoked(lockTs).size).toBeGreaterThan(10);
    expect(registered(libRs).has('lock_state')).toBe(true);
    expect(definedInRecords(recordsRs).has('open_protected_backup')).toBe(true);
  });

  it('every command lock.ts names is registered with the shell', () => {
    const shell = registered(libRs);
    const missing = [...invoked(lockTs)].filter((name) => !shell.has(name));
    expect(missing).toEqual([]);
  });

  it('every password command the shell registers is named in lock.ts', () => {
    const screens = invoked(lockTs);
    const shell = registered(libRs);
    const unused = [...definedInRecords(recordsRs)].filter((name) => shell.has(name) && !screens.has(name));
    expect(unused).toEqual([]);
    // And none is defined in records.rs without being registered.
    const unregistered = [...definedInRecords(recordsRs)].filter((name) => !shell.has(name));
    expect(unregistered).toEqual([]);
  });

  it('would notice a renamed command', () => {
    const renamed = lockTs.replace("invoke('unlock_records'", "invoke('unlock_the_records'");
    expect([...invoked(renamed)].filter((name) => !registered(libRs).has(name))).toEqual(['unlock_the_records']);
  });
});
