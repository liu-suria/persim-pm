import { mapEndpointRow, type EndpointRow } from './endpoint-mapper.js';
import { runTransaction } from '../../db/connection.js';
import { isBuiltinStatusKey, type DictionariesResponse } from '@persim/shared';
import { randomBytes } from 'node:crypto';
import { createLoginThrottle, loginThrottleKey, verifyPasswordConstantTime } from '../../utils/login-guard.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { EndpointDeviceFrame, EndpointItem, ProjectDictionaries } from '@persim/shared';
import {
  DEFAULT_PROJECT_DICTIONARIES,
  loadProjectDictionaries,
  saveProjectDictionaries
} from './dictionaries.js';
import {
  hashPassword,
  logAudit,
  signToken,
  verifyPassword,
  verifySignedToken
} from '../../utils/crypto.js';
import { createId, nowIso, sha256, slugify } from '../../utils/ids.js';
import {
  isValidMemberRoleInput,
  normalizeMemberRole,
  normalizeScopeType,
  parseScopeIdsJson,
  type LegacyProjectMemberRole,
  type MemberScopeType,
  type ProjectMemberRole
} from './permissions.js';
import {
  DEFAULT_STATUS_CONFIGS,
  isValidProjectStatus,
  lifecycleForReviewStatus,
  loadProjectStatusConfigs,
  saveProjectStatusConfigs,
  StatusConfigValidationError,
  type StatusItemConfig
} from './status-config.js';
import {
  DevTokenRow,
  DevTokenTrack,
  EndpointKind,
  MEMBER_COOKIE_NAME,
  MEMBER_SESSION_TTL_MS,
  MemberSessionPayload,
  ProjectMemberRow,
  ProjectSpecRow,
  VALID_TOKEN_TRACKS,
  mapDevTokenRow,
  mapMemberRow,
  mapSpecRow,
  resolveProject,
  safeParseJson,
  verifyMemberCookie
} from './config-shared.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export async function registerDictionaryRoutes(app: FastifyInstance): Promise<void> {
  // ── 6. Project Flexible Dictionaries (Priorities, Roles, Categories, Snippets, etc.) ──

  app.get<{ Params: { id: string } }>('/api/projects/:id/dictionaries', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    return {
      dictionaries: loadProjectDictionaries(app.db, project.id),
      defaults: DEFAULT_PROJECT_DICTIONARIES
    } satisfies Required<DictionariesResponse>;
  });

  app.put<{
    Params: { id: string };
    Body: Partial<ProjectDictionaries> & { dictionaries?: Partial<ProjectDictionaries> };
  }>('/api/projects/:id/dictionaries', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const body = request.body ?? {};
    const source =
      body.dictionaries && typeof body.dictionaries === 'object' ? body.dictionaries : body;
    const dictionaries = saveProjectDictionaries(app.db, project.id, source);

    logAudit(app.db, {
      projectId: project.id,
      action: 'dictionaries.update',
      entityType: 'project',
      entityId: project.id
    });

    return { dictionaries } satisfies DictionariesResponse;
  });
}
