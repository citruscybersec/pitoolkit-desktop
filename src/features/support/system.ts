// The Windows and WebView2 versions, and the app's own log files.
//
// In the installed app the WebView2 version comes from the shell
// (`shell_info` in src-tauri/src/lib.rs) and the Windows version from the
// WebView's own report of its platform. The log files are read from the
// app's log folder with the ordinary file calls. Every function here resolves
// to `null` (or the session's lines) rather than throwing.

import { invoke } from '@tauri-apps/api/core';
import { appLogDir } from '@tauri-apps/api/path';

import { insideApp } from '../../lib/env';
import { listCaseFiles, readFile } from '../../lib/files';
import { scrub, sessionLogLines } from '../../lib/log';

/** The log file's name in the log folder (`LOG_FILE` in src-tauri/src/lib.rs). */
export const LOG_FILE_NAME = 'pitoolkit.log';
/** The most log lines a support file holds. */
export const MAX_LOG_LINES = 1000;
/** And at most this much log text. */
export const MAX_LOG_CHARS = 200_000;

interface HighEntropy {
  platform?: string;
  platformVersion?: string;
}

type NavigatorWithData = Navigator & {
  userAgentData?: { platform?: string; getHighEntropyValues?: (hints: string[]) => Promise<HighEntropy> };
};

/**
 * "Windows 11 (platform 15.0.0)". Windows reports 13 and above for Windows
 * 11 and 1 to 10 for Windows 10.
 */
export function windowsName(platform: string, platformVersion: string): string {
  if (platform !== 'Windows') return `${platform || 'Unknown system'} ${platformVersion}`.trim();
  const major = Number.parseInt(platformVersion, 10);
  const name = Number.isNaN(major) ? 'Windows' : major >= 13 ? 'Windows 11' : major >= 1 ? 'Windows 10' : 'Windows 8.1 or older';
  return `${name} (platform ${platformVersion})`;
}

/** The operating system, as the WebView reports it, or `null`. */
export async function operatingSystem(): Promise<string | null> {
  try {
    const nav = (typeof navigator === 'undefined' ? undefined : navigator) as NavigatorWithData | undefined;
    const data = nav?.userAgentData;
    if (data?.getHighEntropyValues) {
      const values = await data.getHighEntropyValues(['platform', 'platformVersion']);
      if (values.platform) return windowsName(values.platform, values.platformVersion ?? '');
    }
    const fromAgent = /Windows NT ([\d.]+)/.exec(nav?.userAgent ?? '');
    if (fromAgent) return `Windows NT ${fromAgent[1]} (Windows 10 or 11)`;
    return nav?.platform ? nav.platform : null;
  } catch {
    return null;
  }
}

/** The WebView2 version in the app; in preview, the browser's. */
export async function webviewVersion(): Promise<string | null> {
  try {
    if (insideApp) {
      const info = await invoke<{ webview: string | null }>('shell_info');
      return info.webview ? `WebView2 ${info.webview}` : null;
    }
    const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
    const browser = /(Edg|Chrome|Firefox|Version)\/([\d.]+)/.exec(agent);
    return browser ? `Preview in a browser (${browser[1] === 'Edg' ? 'Edge' : browser[1]} ${browser[2]})` : 'Preview in a browser';
  } catch {
    return null;
  }
}

/** The app's log folder, or `null` (always `null` in preview, which has none). */
export async function logFolder(): Promise<string | null> {
  if (!insideApp) return null;
  try {
    return await appLogDir();
  } catch {
    return null;
  }
}

/** A line from the log file, scrubbed again unless it came from the screens (which scrub before they log). */
export function rescrubLine(line: string): string {
  const match = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2} [A-Z]+ +\[([^\]]+)\] )(.*)$/.exec(line);
  if (!match) return scrub(line);
  return match[2] === 'screens' ? line : `${match[1]}${scrub(match[3])}`;
}

/** The last `MAX_LOG_LINES` lines, cut to `MAX_LOG_CHARS` from the start. */
export function lastLines(lines: readonly string[]): string[] {
  const kept = lines.filter((line) => line.trim() !== '').slice(-MAX_LOG_LINES);
  let total = kept.reduce((sum, line) => sum + line.length + 1, 0);
  while (kept.length > 0 && total > MAX_LOG_CHARS) total -= kept.shift()!.length + 1;
  return kept;
}

export interface RecentLog {
  source: 'file' | 'session';
  lines: string[];
  /** Why the file could not be read, in words for the support file. */
  note?: string;
}

/**
 * The recent log, oldest first. In the app: the log file, with the newest
 * earlier file before it when the current one is short. In preview, or when
 * the file cannot be read: this session's lines.
 */
export async function recentLog(): Promise<RecentLog> {
  const session = (): string[] => lastLines(sessionLogLines());
  const folder = await logFolder();
  if (folder === null) {
    return {
      source: 'session',
      lines: session(),
      note: insideApp ? 'The log folder could not be found, so this is only what happened since PIToolkit was opened.' : undefined,
    };
  }
  try {
    const entries = await listCaseFiles(folder);
    const earlier = entries
      .filter((entry) => !entry.isDir && /^pitoolkit_.*\.log$/.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .reverse();
    const names = [...(earlier[0] ? [earlier[0]] : []), ...(entries.some((e) => e.name === LOG_FILE_NAME) ? [LOG_FILE_NAME] : [])];
    const join = (name: string) => `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') ? '\\' : '/'}${name}`;
    const lines: string[] = [];
    for (const name of names) {
      const text = new TextDecoder().decode(await readFile(join(name)));
      lines.push(...text.split(/\r?\n/));
    }
    if (lines.length === 0) return { source: 'session', lines: session(), note: 'The log file is empty or missing, so this is only what happened since PIToolkit was opened.' };
    return { source: 'file', lines: lastLines(lines).map(rescrubLine) };
  } catch {
    return {
      source: 'session',
      lines: session(),
      note: 'The log file could not be read, so this is only what happened since PIToolkit was opened.',
    };
  }
}
