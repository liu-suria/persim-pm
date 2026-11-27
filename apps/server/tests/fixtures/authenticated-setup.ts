// Suites exercising post-setup behavior bootstrap their private database as its deployment owner.
import { randomBytes } from 'node:crypto';
import { createApp as createServer } from '../../src/app.js';
const setupToken = randomBytes(32).toString('hex');
export async function createApp(...args: Parameters<typeof createServer>) {
  process.env.SURIA_V2_SETUP_TOKEN = setupToken;
  const app = await createServer(...args);
  app.addHook('onRequest', async request => {
    if (request.url === '/api/auth/setup') request.headers['x-suria-setup-token'] = setupToken;
  });
  return app;
}
