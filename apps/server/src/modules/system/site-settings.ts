import { readAllSystemSettings } from '../../utils/system-settings.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import { DEFAULT_SITE_SETTINGS, type PublicSiteSettings } from '@persim/shared';
import { requestHost, requestProto } from '../../utils/request-origin.js';
import { envSetting } from '../../config/env.js';

export function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function resolveSystemSettings(
  db: DatabaseSync,
  request: FastifyRequest
): PublicSiteSettings {
  const map = readAllSystemSettings(db);

  let workbenchUrl = (map.get('workbenchUrl') ?? map.get('workbench_url') ?? '').trim();
  if (!workbenchUrl) {
    const envUrl = envSetting('publicUrl') ?? '';
    if (envUrl) {
      workbenchUrl = stripTrailingSlash(envUrl);
    } else {
      const host = requestHost(request);
      const proto = requestProto(request);
      if (host) {
        workbenchUrl = `${proto}://${host}`;
      } else {
        workbenchUrl = DEFAULT_SITE_SETTINGS.workbenchUrl;
      }
    }
  } else {
    workbenchUrl = stripTrailingSlash(workbenchUrl);
  }

  const previewUrlTemplate =
    (map.get('previewUrlTemplate') ?? map.get('preview_url_template') ?? '').trim() ||
    DEFAULT_SITE_SETTINGS.previewUrlTemplate;
  const siteName =
    (map.get('siteName') ?? map.get('site_name') ?? '').trim() || DEFAULT_SITE_SETTINGS.siteName;

  return {
    workbenchUrl,
    previewUrlTemplate,
    siteName
  };
}
