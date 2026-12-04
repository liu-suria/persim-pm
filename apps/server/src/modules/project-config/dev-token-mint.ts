import { randomBytes } from 'node:crypto';
import { createId, sha256 } from '../../utils/ids.js';

/**
 * A new developer token: the raw value shown once, and what dev_tokens stores (hash and display prefix).
 * Workbench-issued, per-requirement and personal review tokens share this format.
 */
export function mintDevToken(): { id: string; rawToken: string; tokenHash: string; tokenPrefix: string } {
  const rawToken = `suria_dev_${randomBytes(24).toString('hex')}`;
  return { id: createId('dtk'), rawToken, tokenHash: sha256(rawToken), tokenPrefix: rawToken.slice(0, 18) };
}
