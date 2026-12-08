/**
 * One size limit for portable project bundles, shared by export and import, so export never hands out a file
 * that import refuses. Import accepts a request body up to PORTABLE_IMPORT_BODY_LIMIT; the body is the bundle
 * plus a small envelope (`{"bundle":…,"newSlug":…,"newName":…}`), so the bundle itself may use at most
 * PORTABLE_BUNDLE_MAX_BYTES.
 */
export const PORTABLE_IMPORT_BODY_LIMIT = 32 * 1024 * 1024;
const PORTABLE_IMPORT_ENVELOPE_RESERVE = 64 * 1024;
export const PORTABLE_BUNDLE_MAX_BYTES = PORTABLE_IMPORT_BODY_LIMIT - PORTABLE_IMPORT_ENVELOPE_RESERVE;

/** Bytes as MiB with one decimal, for messages. */
export function formatMiB(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1) + ' MiB';
}
