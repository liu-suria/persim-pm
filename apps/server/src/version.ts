import { readFileSync } from 'node:fs';

// Both src/ (tsx) and dist/ resolve the same installed application manifest.
export const workbenchVersion: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
