export const RECORDS_FOLDER: string;
export function newestMigration(root: string): number;
export function recordsFileNames(level: number): { db: string; json: string };
export function missingRecordsFiles(root: string, level: number): string[];
