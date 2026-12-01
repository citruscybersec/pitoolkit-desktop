// App settings: one text value per key in the `settings` table.
//
// Always use the key constants below. Values are stored as text; money is
// whole cents written as a whole number (`"12500"`), never a decimal.

import { getDb } from './db';

/** Where new case folders are created. The new-case form remembers the last one used. */
export const DEFAULT_PARENT_FOLDER = 'default_parent_folder';
export const BUSINESS_NAME = 'business_name';
export const INVESTIGATOR_NAME = 'investigator_name';
export const LICENSE_NUMBER = 'license_number';
export const BUSINESS_ADDRESS = 'business_address';
export const BUSINESS_PHONE = 'business_phone';
export const BUSINESS_EMAIL = 'business_email';
/** Whole cents. */
export const DEFAULT_HOURLY_RATE_CENTS = 'default_hourly_rate_cents';
/** Whole cents. */
export const DEFAULT_SERVICE_FEE_CENTS = 'default_service_fee_cents';
export const INVOICE_PREFIX = 'invoice_prefix';
/** A whole number of 1 or more. */
export const INVOICE_NEXT_NUMBER = 'invoice_next_number';
export const BACKUP_FOLDER = 'backup_folder';
/** UTC, as an ISO 8601 date-time (`2026-11-27T14:05:00.000Z`). */
export const LAST_BACKUP_AT = 'last_backup_at';
/** The folder holding the PI's own Word templates. Empty or unset: the built-in templates are used. */
export const TEMPLATES_FOLDER = 'templates_folder';
/** `"1"` or `"0"`: ask GitHub for a newer version when the app starts. Unset means on. */
export const CHECK_UPDATES_AT_START = 'check_updates_at_start';
/**
 * The sections of the app the PI has switched off, as their ids separated by
 * commas (`"billing,service"`). Only the ones that are off are stored, so a
 * section added in a later version starts on. Read and write it through
 * `src/lib/sections.ts`.
 */
export const SECTIONS_OFF = 'sections_off';
/**
 * The first-start guide. `"open"`: it shows when the app opens, until it is
 * finished or skipped (set when it first appears, and by "Run the set-up
 * guide again" in Settings). `"finished"`, `"skipped"` or `"not-needed"` (an
 * install already in use when the guide arrived): it does not show. Unset:
 * not decided yet; the guide decides the next time the records open.
 */
export const FIRST_START = 'first_start';
/**
 * The extra fees a service job's form offers in one click, as JSON:
 * `[{ "name": "Out of county", "amountCents": 2500 }]`, `amountCents` whole
 * cents or null for none usual. Unset: the PI has not yet been offered the
 * suggested names; `[]` once they have been and said no.
 */
export const SERVICE_EXTRA_FEES = 'service_extra_fees';
/** The value of `FIRST_START` that makes the guide show. */
export const FIRST_START_OPEN = 'open';

export const SETTING_KEYS = [
  DEFAULT_PARENT_FOLDER,
  BUSINESS_NAME,
  INVESTIGATOR_NAME,
  LICENSE_NUMBER,
  BUSINESS_ADDRESS,
  BUSINESS_PHONE,
  BUSINESS_EMAIL,
  DEFAULT_HOURLY_RATE_CENTS,
  DEFAULT_SERVICE_FEE_CENTS,
  INVOICE_PREFIX,
  INVOICE_NEXT_NUMBER,
  BACKUP_FOLDER,
  LAST_BACKUP_AT,
  TEMPLATES_FOLDER,
  CHECK_UPDATES_AT_START,
  SECTIONS_OFF,
  FIRST_START,
  SERVICE_EXTRA_FEES,
] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];

/** The stored value, or `null` if the setting has never been saved. */
export async function getSetting(key: SettingKey): Promise<string | null> {
  const db = await getDb();
  const rows = await db.select<{ value: string }>('SELECT value FROM settings WHERE key = $1', [key]);
  return rows.length > 0 ? rows[0].value : null;
}

/** Saves a value, replacing any earlier one. */
export async function setSetting(key: SettingKey, value: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
  for (const listener of listeners) {
    try {
      listener(key);
    } catch {
      // A screen's listener must not make the save look failed.
    }
  }
}

const listeners = new Set<(key: SettingKey) => void>();

/** Calls `listener` with the key after `setSetting` saves it. Returns an unsubscribe function. */
export function subscribeToSettingChanges(listener: (key: SettingKey) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * A setting read as a whole number, for cents and counters. Returns
 * `fallback` when the setting is missing or is not a whole number.
 */
export async function getIntegerSetting(key: SettingKey, fallback: number): Promise<number> {
  const value = await getSetting(key);
  if (value === null || !/^-?\d+$/.test(value.trim())) return fallback;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}
