/** Milestone order used everywhere: most recently confirmed first, unconfirmed last. */
export function byNewestConfirmation(a: { confirmedAt?: string | null }, b: { confirmedAt?: string | null }): number {
  const ta = a.confirmedAt ? new Date(a.confirmedAt).getTime() : 0;
  const tb = b.confirmedAt ? new Date(b.confirmedAt).getTime() : 0;
  return tb - ta;
}
