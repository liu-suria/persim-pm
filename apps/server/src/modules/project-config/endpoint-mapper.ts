import { parseEndpointTargetUsersJson, parseJsonStringArray } from '../../utils/json.js';
import type { EndpointDeviceFrame, EndpointItem, EndpointKind } from '@persim/shared';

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

/** Preset menu paths are display hints: a bad stored row reads as none so the rest of the endpoint list still loads. */
function presetMenuPaths(raw: unknown): string[] {
  try {
    return parseJsonStringArray(raw);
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
    presetMenuPaths: presetMenuPaths(row.menu_paths_json),
    status: row.status
  };
}
