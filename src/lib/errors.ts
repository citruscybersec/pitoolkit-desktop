/** Turns whatever was thrown into a message worth showing. */
export function errorMessage(error: unknown): string {
  if (typeof error === 'string' && error.trim() !== '') return error;
  if (error instanceof Error && error.message.trim() !== '') return error.message;
  return 'Something went wrong. Please try again.';
}

/**
 * The desktop app reports failures as plain strings; this makes every
 * failure an `Error`, so `catch` blocks can treat them alike.
 */
export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(errorMessage(error));
}

/**
 * Thrown when a save wrote part of what was asked and not the rest, such as
 * a job's details but not its extra fees. The message says what was saved,
 * what may not have been, and what to do, so a screen shows it as it is,
 * without its usual "… was not saved." in front.
 */
export class PartlySavedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PartlySavedError';
  }
}

/** `text` as a sentence: trimmed, ending with a full stop unless it already ends a sentence. */
export function asSentence(text: string): string {
  const trimmed = text.trim();
  return trimmed === '' || /[.?!]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** What a screen shows when a save failed: `notSaved` in front, unless only part of it failed. */
export function saveFailureMessage(notSaved: string, error: unknown): string {
  return error instanceof PartlySavedError ? error.message : `${notSaved} ${errorMessage(error)}`;
}
