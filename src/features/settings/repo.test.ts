import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDb } from '../../lib/db';
import {
  BACKUP_FOLDER,
  BUSINESS_ADDRESS,
  BUSINESS_EMAIL,
  BUSINESS_NAME,
  BUSINESS_PHONE,
  DEFAULT_HOURLY_RATE_CENTS,
  DEFAULT_PARENT_FOLDER,
  DEFAULT_SERVICE_FEE_CENTS,
  INVESTIGATOR_NAME,
  INVOICE_NEXT_NUMBER,
  INVOICE_PREFIX,
  LICENSE_NUMBER,
  getSetting,
  setSetting,
} from '../../lib/settings';
import { createTestDb } from '../../test/db';
import { createCase } from '../../shared/cases';
import { createJob } from '../service/repo';
import { DEFAULT_INVOICE_NEXT_NUMBER, DEFAULT_INVOICE_PREFIX, createInvoice } from '../billing/repo';
import {
  BILLING_DEFAULT_NEXT_NUMBER,
  BILLING_DEFAULT_PREFIX,
  loadBackupSettings, loadBusiness, loadDefaults, pickCaseFolderLocation, saveBackupFolder, saveBusiness, saveCaseFolderLocation, saveDefaults, loadHourlyRate, saveHourlyRate, ValidationError } from './repo';
import { parseInvoiceNumber, validateDefaults, type DefaultsValues } from './values';

// As if installed in the usual place.
const PROGRAM = 'C:\\Users\\Dana\\AppData\\Local\\PIToolkit';
vi.mock('../../lib/folders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/folders')>();
  const installed = { program: 'C:\\Users\\Dana\\AppData\\Local\\PIToolkit', data: [], documents: null };
  return { ...actual, appFolderRefusal: async (folder: string) => actual.appFolderRefusalFor(folder, installed) };
});

// The folder picker, as the PI would answer it: a folder, or `null` for Cancel.
const picker = vi.hoisted(() => ({ answer: null as string | null, startIn: [] as (string | undefined)[] }));
vi.mock('../../lib/files', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/files')>()),
  pickFolder: (_title: string, startIn?: string) => {
    picker.startIn.push(startIn);
    return Promise.resolve(picker.answer);
  },
}));

beforeEach(async () => {
  await createTestDb();
  picker.answer = null;
  picker.startIn = [];
});

const goodDefaults: DefaultsValues = {
  hourlyRateCents: 9500,
  serviceFeeCents: 4500,
  parentFolder: 'Z:\\Cases',
  invoicePrefix: 'INV-',
  invoiceNext: '1001',
};

describe('business details', () => {
  it('reads empty values when nothing is saved', async () => {
    expect(await loadBusiness()).toEqual({
      businessName: '', investigatorName: '', licenseNumber: '', address: '', phone: '', email: '',
    });
  });

  it('saves each value trimmed under its own key and reads it back', async () => {
    await saveBusiness({
      businessName: '  Northgate Investigations ',
      investigatorName: ' Sam Reyes',
      licenseNumber: 'PI-1234 ',
      address: ' 1 Main St\nSuite 2 ',
      phone: ' 555-0100',
      email: ' sam@example.com ',
    });
    expect(await getSetting(BUSINESS_NAME)).toBe('Northgate Investigations');
    expect(await getSetting(INVESTIGATOR_NAME)).toBe('Sam Reyes');
    expect(await getSetting(LICENSE_NUMBER)).toBe('PI-1234');
    expect(await getSetting(BUSINESS_ADDRESS)).toBe('1 Main St\nSuite 2');
    expect(await getSetting(BUSINESS_PHONE)).toBe('555-0100');
    expect(await getSetting(BUSINESS_EMAIL)).toBe('sam@example.com');
    expect((await loadBusiness()).businessName).toBe('Northgate Investigations');
  });

  it('rejects a bad email and over-long text without saving anything', async () => {
    const base = await loadBusiness();
    const error = await saveBusiness({ ...base, businessName: 'x'.repeat(201), email: 'nope' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(Object.keys((error as ValidationError<unknown>).problems).sort()).toEqual(['businessName', 'email']);
    expect(await getSetting(BUSINESS_NAME)).toBeNull();
  });

  it('allows clearing a value', async () => {
    await setSetting(BUSINESS_PHONE, '555');
    await saveBusiness({ ...(await loadBusiness()), phone: '   ' });
    expect(await getSetting(BUSINESS_PHONE)).toBe('');
  });

  it('says some changes may be saved when a write fails part-way', async () => {
    const db = await getDb();
    const real = db.execute.bind(db);
    let calls = 0;
    vi.spyOn(db, 'execute').mockImplementation((sql, params) =>
      ++calls === 3 ? Promise.reject(new Error('disk full')) : real(sql, params),
    );
    await expect(saveBusiness(await loadBusiness())).rejects.toThrow(/disk full.*Some of the changes were saved/s);
  });
});

describe('the hourly rate where it may be left empty', () => {
  it('is nothing until one is saved, and an empty box saves nothing', async () => {
    expect(await loadHourlyRate()).toBeNull();
    await saveHourlyRate(null, null);
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBeNull();
  });

  it('saves an amount in whole cents, zero included, and reads it back', async () => {
    await saveHourlyRate(9500, null);
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('9500');
    expect(await loadHourlyRate()).toBe(9500);
    await saveHourlyRate(0, 9500);
    expect(await loadHourlyRate()).toBe(0);
  });

  it('an emptied box leaves a saved rate as it was', async () => {
    await setSetting(DEFAULT_HOURLY_RATE_CENTS, '12500');
    await saveHourlyRate(null, 12500);
    expect(await loadHourlyRate()).toBe(12500);
  });

  it('does not write a rate that was not changed', async () => {
    await setSetting(DEFAULT_HOURLY_RATE_CENTS, '12500');
    const db = await getDb();
    const execute = vi.spyOn(db, 'execute');
    await saveHourlyRate(12500, 12500);
    expect(execute).not.toHaveBeenCalled();
    execute.mockRestore();
  });

  it('refuses an amount below zero or far too large, and saves nothing', async () => {
    await expect(saveHourlyRate(-1, null)).rejects.toBeInstanceOf(ValidationError);
    await expect(saveHourlyRate(Number.MAX_SAFE_INTEGER, null)).rejects.toBeInstanceOf(ValidationError);
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBeNull();
  });
});

describe('defaults', () => {
  it('saves money as integer cents and numbers as integers, in the stored forms', async () => {
    const loaded = await loadDefaults();
    const typed = { ...goodDefaults, invoicePrefix: 'PI-', invoiceNext: '2001' };
    await saveDefaults(typed, loaded);
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('9500');
    expect(await getSetting(DEFAULT_SERVICE_FEE_CENTS)).toBe('4500');
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('Z:\\Cases');
    expect(await getSetting(INVOICE_PREFIX)).toBe('PI-');
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBe('2001');
    const again = await loadDefaults();
    expect(again.values).toEqual(typed);
    expect(again.invoiceNext).toBe(2001);
  });

  it('accepts zero, and trims the prefix', async () => {
    await saveDefaults({ ...goodDefaults, hourlyRateCents: 0, serviceFeeCents: 0, invoicePrefix: '  A-  ' }, await loadDefaults());
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('0');
    expect(await getSetting(INVOICE_PREFIX)).toBe('A-');
  });

  it.each([
    ['blank rate', { hourlyRateCents: null }, 'hourlyRateCents'],
    ['negative rate', { hourlyRateCents: -100 }, 'hourlyRateCents'],
    ['blank fee', { serviceFeeCents: null }, 'serviceFeeCents'],
    ['negative fee', { serviceFeeCents: -1 }, 'serviceFeeCents'],
    ['huge rate', { hourlyRateCents: 100_000_001 }, 'hourlyRateCents'],
    ['letters in the invoice number', { invoiceNext: 'abc' }, 'invoiceNext'],
    ['decimal invoice number', { invoiceNext: '10.5' }, 'invoiceNext'],
    ['zero invoice number', { invoiceNext: '0' }, 'invoiceNext'],
    ['negative invoice number', { invoiceNext: '-3' }, 'invoiceNext'],
    ['over-long prefix', { invoicePrefix: 'x'.repeat(21) }, 'invoicePrefix'],
  ] as const)('rejects a %s and saves nothing', async (_name, patch, field) => {
    const loaded = await loadDefaults();
    const error = await saveDefaults({ ...goodDefaults, ...patch }, loaded).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(Object.keys((error as ValidationError<unknown>).problems)).toEqual([field]);
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBeNull();
    expect(await getSetting(INVOICE_PREFIX)).toBeNull();
  });

  it('needs a rate and a fee even on first save, so every default is deliberate', async () => {
    const loaded = await loadDefaults();
    expect(loaded.values.hourlyRateCents).toBeNull();
    await expect(saveDefaults(loaded.values, loaded)).rejects.toBeInstanceOf(ValidationError);
  });

  it('with Billing off, saves where new case folders go and leaves the hidden billing defaults exactly as they were', async () => {
    await setSetting(INVOICE_NEXT_NUMBER, '1042');
    const loaded = await loadDefaults();
    // No rate or fee was ever set, which would stop a save with Billing on; the boxes are hidden, so it must not.
    expect(loaded.values.hourlyRateCents).toBeNull();
    const saved = await saveDefaults(
      { ...loaded.values, parentFolder: 'Z:\\Cases', hourlyRateCents: 999, invoicePrefix: 'X-', invoiceNext: 'abc' },
      loaded,
      { billing: false },
    );
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('Z:\\Cases');
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBeNull();
    expect(await getSetting(DEFAULT_SERVICE_FEE_CENTS)).toBeNull();
    expect(await getSetting(INVOICE_PREFIX)).toBeNull();
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBe('1042');
    expect(saved.values.hourlyRateCents).toBeNull();
    expect(validateDefaults({ ...goodDefaults, hourlyRateCents: null, invoiceNext: 'abc' }, 1042, { billing: false })).toEqual({});
  });

  it('rejects a blank invoice number once one exists, but accepts blank when none was ever set', () => {
    expect(validateDefaults({ ...goodDefaults, invoiceNext: '' }, 1042).invoiceNext).toBeDefined();
    expect(validateDefaults({ ...goodDefaults, invoiceNext: '' }, null).invoiceNext).toBeUndefined();
  });

  it('parses invoice numbers', () => {
    expect(parseInvoiceNumber(' 1001 ')).toBe(1001);
    expect(parseInvoiceNumber('')).toBeNull();
    expect(parseInvoiceNumber('1e3')).toBe('invalid');
    expect(parseInvoiceNumber('99999999999999999999')).toBe('invalid');
  });

  it('does not write the invoice number back when the PI did not change it, so billing cannot be moved backwards', async () => {
    await setSetting(INVOICE_NEXT_NUMBER, '1001');
    await setSetting(DEFAULT_HOURLY_RATE_CENTS, '9500');
    await setSetting(DEFAULT_SERVICE_FEE_CENTS, '4500');
    const loaded = await loadDefaults(); // the screen opens showing 1001
    await setSetting(INVOICE_NEXT_NUMBER, '1005'); // billing creates invoices meanwhile
    await saveDefaults({ ...loaded.values, hourlyRateCents: 12000 }, loaded);
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBe('1005');
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('12000');
  });

  it('writes the invoice number when the PI changed it', async () => {
    await setSetting(INVOICE_NEXT_NUMBER, '1001');
    const loaded = await loadDefaults();
    loaded.values.hourlyRateCents = 9500;
    loaded.values.serviceFeeCents = 0;
    const saved = await saveDefaults({ ...loaded.values, invoiceNext: '2000' }, loaded);
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBe('2000');
    expect(saved.invoiceNext).toBe(2000);
  });

  it('does not write the case folder location back when it was not changed', async () => {
    await setSetting(DEFAULT_PARENT_FOLDER, 'Z:\\Old');
    const loaded = await loadDefaults();
    await setSetting(DEFAULT_PARENT_FOLDER, 'Z:\\NewerFromNewCaseForm');
    await saveDefaults({ ...loaded.values, hourlyRateCents: 1, serviceFeeCents: 1 }, loaded);
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('Z:\\NewerFromNewCaseForm');
  });

  it('shows the number billing would use when the stored one is not a whole number of 1 or more', async () => {
    for (const stored of ['abc', '0', '-5']) {
      await setSetting(INVOICE_NEXT_NUMBER, stored);
      const loaded = await loadDefaults();
      expect(loaded.values.invoiceNext).toBe('1001');
      expect(loaded.invoiceNext).toBe(1001);
    }
  });

  it('on a fresh install shows billing’s defaults, the INV- prefix and number 1001', async () => {
    const loaded = await loadDefaults();
    expect(loaded.values.invoicePrefix).toBe(DEFAULT_INVOICE_PREFIX);
    expect(loaded.values.invoiceNext).toBe(String(DEFAULT_INVOICE_NEXT_NUMBER));
    expect(loaded.values.hourlyRateCents).toBeNull();
    expect(loaded.values.serviceFeeCents).toBeNull();
    // The screen's copies of billing's defaults must not drift from billing's own.
    expect(BILLING_DEFAULT_PREFIX).toBe(DEFAULT_INVOICE_PREFIX);
    expect(BILLING_DEFAULT_NEXT_NUMBER).toBe(DEFAULT_INVOICE_NEXT_NUMBER);
  });

  it('first save to set the rate writes only what was changed, so the first invoice is still INV-1001', async () => {
    const loaded = await loadDefaults();
    await saveDefaults({ ...loaded.values, hourlyRateCents: 9500, serviceFeeCents: 7500 }, loaded);
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('9500');
    expect(await getSetting(DEFAULT_SERVICE_FEE_CENTS)).toBe('7500');
    expect(await getSetting(INVOICE_PREFIX)).toBeNull();
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBeNull();
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBeNull();
    const caseId = (await createCase({ title: 'C', folderPath: 'Z:\\C' })).id;
    const job = await createJob(caseId, {
      recipientName: 'R', recipientContactId: null, documents: '', serviceAddress: '', deadline: null, courtDate: null, instructions: '', feeCents: 7500,
    });
    const invoice = await createInvoice(caseId, { timeIds: [], expenseIds: [], serviceJobIds: [job.id] });
    const rows = await (await getDb()).select<{ number: string }>('SELECT number FROM invoices WHERE id = $1', [invoice.invoiceId]);
    expect(rows[0].number).toBe('INV-1001');
  });

  it('still saves a prefix the PI deliberately cleared', async () => {
    const loaded = await loadDefaults();
    await saveDefaults({ ...loaded.values, hourlyRateCents: 1, serviceFeeCents: 1, invoicePrefix: '' }, loaded);
    expect(await getSetting(INVOICE_PREFIX)).toBe('');
    expect((await loadDefaults()).values.invoicePrefix).toBe('');
  });

  it('does not rewrite a rate or fee that was not changed', async () => {
    await setSetting(DEFAULT_HOURLY_RATE_CENTS, '9500');
    await setSetting(DEFAULT_SERVICE_FEE_CENTS, '4500');
    const loaded = await loadDefaults();
    await setSetting(DEFAULT_SERVICE_FEE_CENTS, '5000'); // changed elsewhere meanwhile
    await saveDefaults({ ...loaded.values, hourlyRateCents: 9600 }, loaded);
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('9600');
    expect(await getSetting(DEFAULT_SERVICE_FEE_CENTS)).toBe('5000');
  });
});

describe('backup settings', () => {
  it('saves the folder trimmed and reads it with the last backup time', async () => {
    expect(await loadBackupSettings()).toEqual({ folder: '', lastBackupAt: null });
    await saveBackupFolder('  \\\\synology\\share\\Backups ');
    expect(await getSetting(BACKUP_FOLDER)).toBe('\\\\synology\\share\\Backups');
  });

  it('refuses a backup folder in the program folder and keeps the one saved before', async () => {
    await saveBackupFolder('Z:\\Backups');
    await expect(saveBackupFolder(`${PROGRAM}\\Backups`)).rejects.toThrow(/installed in/);
    expect(await getSetting(BACKUP_FOLDER)).toBe('Z:\\Backups');
  });
});

describe('where new case folders go', () => {
  it('refuses the program folder and saves nothing else from the form', async () => {
    const loaded = await loadDefaults();
    await expect(saveDefaults({ ...goodDefaults, hourlyRateCents: 12300, parentFolder: PROGRAM }, loaded)).rejects.toThrow(
      /Nothing was saved.*installed in/,
    );
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBeNull();
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBeNull();
  });

  it('still saves the other defaults when an old location in the program folder is left unchanged', async () => {
    await setSetting(DEFAULT_PARENT_FOLDER, PROGRAM);
    const loaded = await loadDefaults();
    await saveDefaults({ ...goodDefaults, hourlyRateCents: 12300, parentFolder: PROGRAM }, loaded);
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('12300');
  });
});

describe('saving only where new case folders go', () => {
  it('saves the folder trimmed on a fresh install, writing no billing default (none was ever set)', async () => {
    await saveCaseFolderLocation('  Z:\\Cases ');
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('Z:\\Cases');
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBeNull();
    expect(await getSetting(DEFAULT_SERVICE_FEE_CENTS)).toBeNull();
    expect(await getSetting(INVOICE_PREFIX)).toBeNull();
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBeNull();
  });

  it('leaves the other defaults exactly as saved, and clears the folder with an empty one', async () => {
    await setSetting(DEFAULT_HOURLY_RATE_CENTS, '9500');
    await setSetting(INVOICE_NEXT_NUMBER, '1042');
    await saveCaseFolderLocation('Z:\\Cases');
    await saveCaseFolderLocation('');
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('');
    expect(await getSetting(DEFAULT_HOURLY_RATE_CENTS)).toBe('9500');
    expect(await getSetting(INVOICE_NEXT_NUMBER)).toBe('1042');
  });

  it('refuses the program folder, as Save defaults does, and keeps the folder saved before', async () => {
    await saveCaseFolderLocation('Z:\\Cases');
    await expect(saveCaseFolderLocation(`${PROGRAM}\\Cases`)).rejects.toThrow(/Nothing was saved.*installed in/);
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBe('Z:\\Cases');
  });

  it('says plainly that nothing was changed when the write fails', async () => {
    const db = await getDb();
    const real = db.execute.bind(db);
    db.execute = (sql, params) => (sql.includes('INSERT INTO settings') ? Promise.reject(new Error('database is locked')) : real(sql, params));
    await expect(saveCaseFolderLocation('Z:\\Cases')).rejects.toThrow(/could not be saved.*Nothing was changed\./);
  });
});

describe('choosing where new case folders go', () => {
  it('returns the folder chosen, starting the picker at the current one, and saves nothing', async () => {
    picker.answer = 'Z:\\Cases';
    expect(await pickCaseFolderLocation('Y:\\Old cases')).toEqual({ folder: 'Z:\\Cases' });
    expect(picker.startIn).toEqual(['Y:\\Old cases']);
    expect(await getSetting(DEFAULT_PARENT_FOLDER)).toBeNull();
  });

  it('opens the picker in its usual place when no folder is chosen yet', async () => {
    picker.answer = 'Z:\\Cases';
    await pickCaseFolderLocation('');
    expect(picker.startIn).toEqual([undefined]);
  });

  it('returns null when the picker is cancelled', async () => {
    expect(await pickCaseFolderLocation('Z:\\Cases')).toBeNull();
  });

  it('refuses the program folder, with the sentence to show', async () => {
    picker.answer = `${PROGRAM}\\Cases`;
    const picked = await pickCaseFolderLocation('');
    expect(picked).not.toBeNull();
    expect(picked && 'refused' in picked && picked.refused).toMatch(/^That folder was not chosen\. .*installed in/);
  });
});
