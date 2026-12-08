import type { FastifyReply } from 'fastify';
import { CommandError } from '../../utils/command.js';

export function commandReply<T>(reply: FastifyReply, command: () => T) {
  try {
    return command();
  } catch (error) {
    if (error instanceof CommandError) return reply.code(error.statusCode).send({ error: error.message, code: error.code });
    throw error;
  }
}
