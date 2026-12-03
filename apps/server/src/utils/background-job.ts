import type { FastifyInstance } from 'fastify';

/**
 * Runs `run` every `everyMs` until the app closes. The timer never keeps the process alive, and a
 * failure (thrown or rejected) is logged under `name` instead of being lost or stopping later runs.
 * Callers decide whether the job applies at all (file-backed database, not under tests).
 */
export function scheduleBackgroundJob(app: FastifyInstance, name: string, everyMs: number, run: () => unknown): void {
  const failed = (err: unknown) => app.log.error({ err }, `${name} failed`);
  const timer = setInterval(() => {
    try {
      const result = run();
      if (result instanceof Promise) result.catch(failed);
    } catch (err) {
      failed(err);
    }
  }, everyMs);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));
}
