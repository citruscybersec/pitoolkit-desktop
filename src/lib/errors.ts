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
