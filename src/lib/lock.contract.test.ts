// The screens' contract with the shell, read from both sides: every command
// `lock.ts` invokes is registered in the shell's handler list, and every
// password command the shell defines in `records.rs` and registers is one
// `lock.ts` invokes. A name changed on one side only fails here, which the
// mocked `invoke` in the other tests could not catch. The arguments each call
// sends are compared with the ones the shell's command takes, by name, and
// the names read from each answer with the shell's (in `records.rs`'s own
// tests, which serialise the answers).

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

/** The text between the bracket at `start` and its match, exclusive. */
function bracketed(text: string, start: number, open: string, close: string): string {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === open) depth += 1;
    else if (text[i] === close) {
      depth -= 1;
      if (depth === 0) return text.slice(start + 1, i);
    }
  }
  throw new Error(`no closing ${close}`);
}

/** The names at the top level of `a, b: x(c, d), e`. */
function namesIn(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let part = '';
  for (const c of list) {
    if ('({[<'.includes(c)) depth += 1;
    else if (')}]>'.includes(c)) depth -= 1;
    else if (c === ',' && depth === 0) {
      parts.push(part);
      part = '';
      continue;
    }
    part += c;
  }
  parts.push(part);
  return parts
    .map((p) => p.split(':')[0].trim().replace(/^mut /, '').trim())
    .filter((p) => p !== '')
    .sort();
}

/** For each command lock.ts invokes, the names of the arguments it sends. */
function sentArguments(source: string): Map<string, string[]> {
  const sent = new Map<string, string[]>();
  for (const match of source.matchAll(/\binvoke(?:<[^>]*>)?\(\s*'([a-z_]+)'\s*(,)?/g)) {
    const at = (match.index ?? 0) + match[0].length;
    sent.set(match[1], match[2] ? namesIn(bracketed(source, source.indexOf('{', at), '{', '}')) : []);
  }
  return sent;
}

const camel = (snake: string) => snake.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** The arguments a shell command takes, as the screens name them, without `app`. */
function takenArguments(source: string, name: string): string[] | null {
  const at = source.search(new RegExp(`pub (?:async )?fn ${name}\\(`));
  if (at < 0) return null;
  const open = source.indexOf('(', at);
  return namesIn(bracketed(source, open, '(', ')'))
    .filter((arg) => arg !== 'app')
    .map(camel)
    .sort();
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

  it('every call sends the very arguments the shell’s command takes', () => {
    const sent = sentArguments(lockTs);
    expect(sent.size).toBeGreaterThanOrEqual(18);
    for (const [name, args] of sent) {
      expect({ name, args: takenArguments(recordsRs, name) ?? takenArguments(libRs, name) }).toEqual({ name, args });
    }
  });

  it('would notice a renamed argument', () => {
    const renamed = lockTs.replace("invoke('unlock_records', { password })", "invoke('unlock_records', { thePassword: password })");
    expect(sentArguments(renamed).get('unlock_records')).toEqual(['thePassword']);
    expect(takenArguments(recordsRs, 'unlock_records')).toEqual(['password']);
  });

  it('would notice a renamed command', () => {
    const renamed = lockTs.replace("invoke('unlock_records'", "invoke('unlock_the_records'");
    expect([...invoked(renamed)].filter((name) => !registered(libRs).has(name))).toEqual(['unlock_the_records']);
  });
});
