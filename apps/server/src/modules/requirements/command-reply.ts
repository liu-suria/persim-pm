import type { FastifyReply } from 'fastify';
import { RequirementCommandError } from './requirement-commands.js';

export function commandReply<T>(reply: FastifyReply, command: () => T) {
  try {
    return command();
  } catch (error) {
    if (error instanceof RequirementCommandError) return reply.code(error.statusCode).send({ error: error.message });
    throw error;
  }
}
