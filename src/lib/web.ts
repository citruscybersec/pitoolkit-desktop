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

/** The longest address the shell accepts. */
export const MAX_WEB_ADDRESS = 2000;

/**
 * The address to open for what the PI typed: as typed when it starts with
 * http:// or https://, with https:// in front when it is a bare name such as
 * `www.example.com`. `null` when it cannot be a web address (empty, spaces
 * inside, another kind of address such as `file:` or `mailto:`).
 */
export function webAddressFor(typed: string): string | null {
  const text = typed.trim();
  if (text === '' || text.length > MAX_WEB_ADDRESS || /[\s"<>\\^`{|}]/.test(text) || /[\u0000-\u001f\u007f]/.test(text)) return null;
  let candidate: string;
  if (/^https?:\/\//i.test(text)) candidate = text;
  else if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^:/]+:\d+(\/|$)/.test(text)) return null; // another scheme
  else if (/^[^/?#.]+(\.[^/?#.]+)+([:/?#]|$)/.test(text)) candidate = `https://${text}`;
  else return null;
  try {
    const url = new URL(candidate);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.hostname === '' || url.username !== '' || url.password !== '') return null;
    return candidate;
  } catch {
    return null;
  }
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
