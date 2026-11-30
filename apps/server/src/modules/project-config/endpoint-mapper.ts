import type { EndpointDeviceFrame, EndpointItem } from '@persim/shared';
import { parseEndpointTargetUsersJson } from '../builtin-ai/prompt-context.js';

type EndpointKind = EndpointItem['kind'];

/** DB row of `endpoints` (shared by project + project-config routes). */
export interface EndpointRow {
  id: string;
  project_id: string;
  code: string;
  name: string;
  kind: EndpointKind;
  code_prefix?: string;
  viewport_width?: number;
  viewport_height?: number;
  device_frame?: string;
  logo_url: string | null;
  brand_color: string;
  tech_stack: string;
  template_id?: string | null;
  description?: string;
  target_users_json?: string;
  supported_features?: string;
  navigation_notes?: string;
  menu_paths_json?: string;
  status: 'active' | 'archived';
}

function parseMenuPathsJson(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.map(v => String(v ?? '').trim()).filter(Boolean)));
  } catch {
    return [];
  }
}

/** Single endpoint mapper (the projects/routes copy used to drop `templateId`). */
export function mapEndpointRow(row: EndpointRow): EndpointItem {
  const frameRaw = String(row.device_frame ?? 'auto');
  const deviceFrame: EndpointDeviceFrame =
    frameRaw === 'phone' || frameRaw === 'tablet' || frameRaw === 'none' ? frameRaw : 'auto';
  return {
    id: row.id,
    projectId: row.project_id,
    code: row.code,
    name: row.name,
    kind: row.kind,
    codePrefix: row.code_prefix ?? '',
    viewportWidth: Number(row.viewport_width ?? 0),
    viewportHeight: Number(row.viewport_height ?? 0),
    deviceFrame,
    logoUrl: row.logo_url,
    brandColor: row.brand_color,
    techStack: row.tech_stack,
    templateId: row.template_id ?? null,
    description: String(row.description ?? ''),
    targetUsers: parseEndpointTargetUsersJson(row.target_users_json),
    supportedFeatures: String(row.supported_features ?? ''),
    navigationNotes: String(row.navigation_notes ?? ''),
    presetMenuPaths: parseMenuPathsJson(row.menu_paths_json),
    status: row.status
  };
}
