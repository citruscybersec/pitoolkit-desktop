// Web addresses the PI types, such as a contact's website, and opening one in
// the PI's own browser.
//
// Only http and https addresses are opened. The shell checks again before it
// hands the address to Windows (`open_web_address` and
// src-tauri/src/web.rs), so the screens cannot make it open anything else,
// such as a file or a program.

import { invoke } from '@tauri-apps/api/core';

import { insideApp } from './env';
import { toError } from './errors';
import { describeError, log } from './log';

/** The longest address the shell accepts, once encoded. */
export const MAX_WEB_ADDRESS = 2000;

/**
 * Characters that cannot be seen: zero-width spaces and joiners, the soft
 * hyphen, direction marks and the byte-order mark. A copied address often
 * carries one, and it would make the address refused or point elsewhere.
 */
const INVISIBLE = /[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g;

/** What the PI typed or pasted, without invisible characters or the spaces around it. Saved as this. */
export function cleanWebAddress(typed: string): string {
  return typed.replace(INVISIBLE, '').trim();
}

/**
 * The last step before the shell, the same as the shell's own
 * (`for_windows` in src-tauri/src/web.rs): a comma becomes `%2C`, because
 * Windows Explorer reads a comma in what it is given as the end of an
 * option, and a `%` that does not start an encoded character becomes `%25`.
 */
export function encodeForShell(address: string): string {
  return address.replace(/,/g, '%2C').replace(/%(?![0-9A-Fa-f]{2})/g, '%25');
}

/**
 * The address to open for what the PI typed, in the encoded form the shell
 * is handed: an international name in its encoded form
 * (`xn--bcher-kva.example.com`), other characters outside plain ASCII
 * percent-encoded, and the characters in `encodeForShell` too. A bare name
 * such as `www.example.com` gets https:// in front. `null` when it cannot be
 * a web address (empty, spaces or quotation marks inside, another kind of
 * address such as `file:` or `mailto:`, a name and password, too long),
 * which is exactly when the shell would refuse it: the shared cases in
 * web-addresses.json are checked on both sides.
 */
export function webAddressFor(typed: string): string | null {
  const text = cleanWebAddress(typed);
  if (text === '' || text.length > MAX_WEB_ADDRESS || /[\s"<>\\^`{|}]/.test(text) || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return null;
  let candidate: string;
  if (/^https?:\/\//i.test(text)) candidate = text;
  else if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^:/]+:\d+(\/|$)/.test(text)) return null; // another scheme
  else if (/^[^/?#.]+(\.[^/?#.]+)+([:/?#]|$)/.test(text)) candidate = `https://${text}`;
  else return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.hostname === '' || url.username !== '' || url.password !== '') return null;
  const encoded = encodeForShell(url.href);
  // What the shell refuses: anything but printable ASCII, and the characters that could end the address.
  if (encoded.length > MAX_WEB_ADDRESS || !/^[\x21-\x7e]+$/.test(encoded) || /["<>\\^`{|}]/.test(encoded)) return null;
  return encoded;
}

/** What happened when the browser was asked to open. */
export type WebOutcome = 'opened' | 'preview';

/** Opens a web address in the PI's browser. Throws when it is not a web address or Windows refused. */
export async function openWebAddress(typed: string): Promise<WebOutcome> {
  const address = webAddressFor(typed);
  if (address === null) throw new Error('This is not a web address, so it was not opened. Check it for typing mistakes.');
  if (!insideApp) {
    log.info('Web address: preview has no browser to hand it to');
    return 'preview';
  }
  try {
    await invoke<void>('open_web_address', { address });
    return 'opened';
  } catch (error) {
    log.warn('Web address could not be opened', { error: describeError(error) });
    throw toError(error);
  }
}
