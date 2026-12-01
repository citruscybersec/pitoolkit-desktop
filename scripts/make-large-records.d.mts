/** The part of a node:sqlite database (or an adapter over sql.js) the generator uses. */
export interface PracticeDatabase {
  prepare(sql: string): {
    run(...params: unknown[]): { lastInsertRowid: number | bigint };
    get(...params: unknown[]): Record<string, unknown>;
  };
}

export interface PracticeFacts {
  busyCaseId: number;
  busyCaseTitle: string;
  busyContactId: number;
  busyContactName: string;
  busiestCaseFileRecords: number;
  serviceAttempts: number;
  years: number;
}

export function seeded(seed: number): {
  next(): number;
  int(min: number, max: number): number;
  pick<T>(list: readonly T[]): T;
  chance(p: number): boolean;
  skewed(mean: number, spread?: number): number;
};

/** The newest schema level the generator knows how to fill. */
export const NEWEST_LEVEL: number;

export function fillPractice(
  db: PracticeDatabase,
  options: { cases: number; seed?: number; today?: string; appVersion?: string; busyScale?: number; level?: number },
): PracticeFacts;
