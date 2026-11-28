import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { openProblemReportEmail, SUPPORT_EMAIL } from './problemReport';

describe('the support address', () => {
  it('is the one in src-tauri/support-email.txt, which the shell reads too', () => {
    const file = readFileSync(join(__dirname, '..', '..', 'src-tauri', 'support-email.txt'), 'utf8');
    expect(SUPPORT_EMAIL).toBe(file.trim());
    expect(SUPPORT_EMAIL).toBe('support@pitoolkit.com');
    // The shell accepts only a plain address; one line, nothing else in the file.
    expect(file.trim().split('\n')).toHaveLength(1);
    expect(SUPPORT_EMAIL).toMatch(/^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+$/);
  });
});

describe('outside the app', () => {
  it('says there is no email program, and does not throw', async () => {
    await expect(openProblemReportEmail('PIToolkit support 2026-11-27 1405.txt')).resolves.toBe('preview');
  });
});
