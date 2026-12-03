// Reading and saving the business details and defaults.

import { errorMessage } from '../../lib/errors';
import { pickFolder, previewSimulation } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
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
  LAST_BACKUP_AT,
  LICENSE_NUMBER,
  getIntegerSetting,
  getSetting,
  setSetting,
} from '../../lib/settings';
import {
  cleanBusiness,
  hasProblems,
  optionalHourlyRateProblem,
  parseInvoiceNumber,
  validateBusiness,
  validateDefaults,
  type BusinessValues,
  type DefaultsValues,
  type Problems,
} from './values';

export class ValidationError<T> extends Error {
  constructor(public readonly problems: Problems<T>) {
    super('Some values need fixing.');
    this.name = 'ValidationError';
  }
}

const text = async (key: Parameters<typeof getSetting>[0]) => (await getSetting(key)) ?? '';

export async function loadBusiness(): Promise<BusinessValues> {
  return {
    businessName: await text(BUSINESS_NAME),
    investigatorName: await text(INVESTIGATOR_NAME),
    licenseNumber: await text(LICENSE_NUMBER),
    address: await text(BUSINESS_ADDRESS),
    phone: await text(BUSINESS_PHONE),
    email: await text(BUSINESS_EMAIL),
  };
}

/** Writes several settings in turn. There are no transactions, so a failure says that some may be saved. */
async function writeAll(entries: [Parameters<typeof setSetting>[0], string][]): Promise<void> {
  let written = 0;
  try {
    for (const [key, value] of entries) {
      await setSetting(key, value);
      written += 1;
    }
  } catch (error) {
    throw new Error(
      `The settings could not be saved (${errorMessage(error)}). ` +
        (written > 0 ? 'Some of the changes were saved. Open this screen again to see what was kept.' : 'Nothing was changed.'),
    );
  }
}

/** Saves the business details, trimmed. Throws `ValidationError` if a value is not acceptable. */
export async function saveBusiness(values: BusinessValues): Promise<BusinessValues> {
  const problems = validateBusiness(values);
  if (hasProblems(problems)) throw new ValidationError(problems);
  const clean = cleanBusiness(values);
  await writeAll([
    [BUSINESS_NAME, clean.businessName],
    [INVESTIGATOR_NAME, clean.investigatorName],
    [LICENSE_NUMBER, clean.licenseNumber],
    [BUSINESS_ADDRESS, clean.address],
    [BUSINESS_PHONE, clean.phone],
    [BUSINESS_EMAIL, clean.email],
  ]);
  return clean;
}

/**
 * What billing uses when the invoice settings have never been saved
 * (`DEFAULT_INVOICE_PREFIX` and `DEFAULT_INVOICE_NEXT_NUMBER` in
 * `src/features/billing/repo.ts`). The screen shows these so that what the PI
 * sees is what the next invoice gets. A test checks they match billing.
 */
export const BILLING_DEFAULT_PREFIX = 'INV-';
export const BILLING_DEFAULT_NEXT_NUMBER = 1001;

export interface LoadedDefaults {
  /** What the screen shows, including billing's defaults for settings never saved. */
  values: DefaultsValues;
  /** The next invoice number billing would use when loaded, for the "only write if changed" rule. */
  invoiceNext: number | null;
}

export async function loadDefaults(): Promise<LoadedDefaults> {
  const rate = await getSetting(DEFAULT_HOURLY_RATE_CENTS);
  const fee = await getSetting(DEFAULT_SERVICE_FEE_CENTS);
  const prefix = await getSetting(INVOICE_PREFIX);
  // The same reading billing does: a missing, unreadable or zero number means 1001.
  let invoiceNext = await getIntegerSetting(INVOICE_NEXT_NUMBER, BILLING_DEFAULT_NEXT_NUMBER);
  if (invoiceNext < 1) invoiceNext = BILLING_DEFAULT_NEXT_NUMBER;
  return {
    values: {
      hourlyRateCents: rate === null ? null : await getIntegerSetting(DEFAULT_HOURLY_RATE_CENTS, 0),
      serviceFeeCents: fee === null ? null : await getIntegerSetting(DEFAULT_SERVICE_FEE_CENTS, 0),
      parentFolder: await text(DEFAULT_PARENT_FOLDER),
      invoicePrefix: prefix ?? BILLING_DEFAULT_PREFIX,
      invoiceNext: String(invoiceNext),
    },
    invoiceNext,
  };
}

/** The default hourly rate in whole cents, or `null` when none has been saved. */
export async function loadHourlyRate(): Promise<number | null> {
  const rate = await getSetting(DEFAULT_HOURLY_RATE_CENTS);
  return rate === null ? null : getIntegerSetting(DEFAULT_HOURLY_RATE_CENTS, 0);
}

/**
 * Saves the default hourly rate from a screen where it may be left empty (the
 * first-start guide). Written only when an amount was entered and it differs
 * from what the screen showed when it opened (`loaded`); an empty box leaves
 * the setting exactly as it was.
 */
export async function saveHourlyRate(cents: number | null, loaded: number | null): Promise<void> {
  const problem = optionalHourlyRateProblem(cents);
  if (problem) throw new ValidationError({ hourlyRateCents: problem });
  if (cents === null || cents === loaded) return;
  await setSetting(DEFAULT_HOURLY_RATE_CENTS, String(cents));
}

/**
 * Saves the defaults. Each setting is written only when the PI changed it
 * from what the screen showed when it opened (`loaded`). Several are other
 * features' settings too (billing advances the invoice number, the new-case
 * form remembers the folder), so a stale value from when the screen opened
 * could otherwise move the number backwards; and a default shown but never
 * saved, such as the INV- prefix, stays unsaved, so billing keeps applying
 * it.
 */
export async function saveDefaults(
  shown: DefaultsValues,
  loaded: LoadedDefaults,
  { billing = true }: { billing?: boolean } = {},
): Promise<LoadedDefaults> {
  // With the Billing section off its boxes are hidden: their settings are left exactly as they were.
  const values: DefaultsValues = billing
    ? shown
    : {
        ...shown,
        hourlyRateCents: loaded.values.hourlyRateCents,
        serviceFeeCents: loaded.values.serviceFeeCents,
        invoicePrefix: loaded.values.invoicePrefix,
        invoiceNext: loaded.values.invoiceNext,
      };
  const problems = validateDefaults(values, loaded.invoiceNext, { billing });
  if (hasProblems(problems)) throw new ValidationError(problems);

  const next = parseInvoiceNumber(values.invoiceNext);
  const prefix = values.invoicePrefix.trim();
  const entries: [Parameters<typeof setSetting>[0], string][] = [];
  if (values.hourlyRateCents !== loaded.values.hourlyRateCents) {
    entries.push([DEFAULT_HOURLY_RATE_CENTS, String(values.hourlyRateCents)]);
  }
  if (values.serviceFeeCents !== loaded.values.serviceFeeCents) {
    entries.push([DEFAULT_SERVICE_FEE_CENTS, String(values.serviceFeeCents)]);
  }
  if (prefix !== loaded.values.invoicePrefix.trim()) entries.push([INVOICE_PREFIX, prefix]);
  if (values.parentFolder.trim() !== loaded.values.parentFolder.trim()) {
    const refused = await appFolderRefusal(values.parentFolder);
    if (refused) throw new Error(`Nothing was saved. ${refused}`);
    entries.push([DEFAULT_PARENT_FOLDER, values.parentFolder.trim()]);
  }
  if (typeof next === 'number' && next !== loaded.invoiceNext) {
    entries.push([INVOICE_NEXT_NUMBER, String(next)]);
  }
  await writeAll(entries);

  const savedNext = typeof next === 'number' ? next : loaded.invoiceNext;
  return {
    values: {
      ...values,
      parentFolder: values.parentFolder.trim(),
      invoicePrefix: prefix,
      invoiceNext: typeof next === 'number' ? String(next) : loaded.values.invoiceNext,
    },
    invoiceNext: savedNext,
  };
}

/** What the PI did in the picker for where new case folders go. */
export type CaseFolderPick =
  /** They chose a folder that can be used. Nothing is saved yet. */
  | { folder: string }
  /** They chose one of PIToolkit's own folders: the sentence to show. */
  | { refused: string }
  /** They cancelled. */
  | null;

/**
 * Opens the folder picker for where new case folders go, starting at
 * `current`, and applies the rule about the app's own folders. Saves
 * nothing: the caller decides (Settings › Storage, the set-up guide and
 * the sidebar's Case files dialog all save it at once with
 * `saveCaseFolderLocation`). Throws a plain message if the picker cannot
 * open.
 */
export async function pickCaseFolderLocation(current: string): Promise<CaseFolderPick> {
  const chosen = await pickFolder('Choose where new case folders are created', current || undefined);
  if (chosen === null) return null;
  const refused = await appFolderRefusal(chosen);
  return refused ? { refused: `That folder was not chosen. ${refused}` } : { folder: chosen };
}

/**
 * Saves only where new case folders go, by the same rules as Save defaults
 * (trimmed, the app's own folders refused, written only when it changed).
 * Nothing else in Defaults is checked or written. An empty `folder` clears it.
 * In preview, `?simulate=case-folder-save-fails` makes it fail.
 */
export async function saveCaseFolderLocation(folder: string): Promise<void> {
  if (previewSimulation() === 'case-folder-save-fails') {
    throw new Error('The settings could not be saved (simulated). Nothing was changed.');
  }
  const loaded = await loadDefaults();
  await saveDefaults({ ...loaded.values, parentFolder: folder }, loaded, { billing: false });
}

export interface BackupSettings {
  folder: string;
  lastBackupAt: string | null;
}

export async function loadBackupSettings(): Promise<BackupSettings> {
  return { folder: (await text(BACKUP_FOLDER)).trim(), lastBackupAt: await getSetting(LAST_BACKUP_AT) };
}

/** Saves the backup folder. Refuses one of the app's own folders (`appFolderRefusal`). */
export async function saveBackupFolder(folder: string): Promise<void> {
  const refused = await appFolderRefusal(folder);
  if (refused) throw new Error(`The backup folder was not changed. ${refused}`);
  await setSetting(BACKUP_FOLDER, folder.trim());
}
