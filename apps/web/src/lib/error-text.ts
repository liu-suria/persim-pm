/** The message to show for a failure: the error's own message, or `fallback` for anything else. */
export function errorText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}
