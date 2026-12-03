import type { DatabaseSync } from 'node:sqlite';
import type { FastifyReply } from 'fastify';
import { runTransaction } from '../db/connection.js';

/** A command refused for a business reason; the route answers with its status and message. */
export class CommandError extends Error {
  constructor(message: string, readonly statusCode = 409, readonly code?: string, readonly details?: Record<string,unknown>) { super(message); }
}

/** Runs a command in one transaction and turns a CommandError into its HTTP answer. */
export function commandTransaction<T>(db: DatabaseSync, reply: FastifyReply, fn: () => T) {
  try {
    return runTransaction(db, fn);
  } catch (err) {
    if (err instanceof CommandError) return reply.code(err.statusCode).send({ error: err.message, code: err.code, ...err.details });
    throw err;
  }
}

/** Refuses the request where an expression is expected: `row ?? refuse('工单不存在', 404)`. */
export function refuse(message: string, statusCode = 409, code?: string, details?: Record<string, unknown>): never {
  throw new CommandError(message, statusCode, code, details);
}
