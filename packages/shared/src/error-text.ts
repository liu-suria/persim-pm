/**
 * The message of a failure, for the workbench, the review site and the server alike: the error's
 * own message, else `fallback`, else the value as text.
 */
export function errorText(err: unknown, fallback?: string): string {
  if (err instanceof Error) return err.message;
  return fallback ?? String(err);
}
