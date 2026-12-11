import type { UiLibraryComponentDoc, UiLibraryFamily, UiLibrarySceneDoc } from '@persim/shared';
import { ADMIN_COMPONENTS, APP_COMPONENTS } from './starter-kit-catalog.js';
import { ADMIN_SCENES, APP_SCENES } from './starter-kit-scenes.js';

/**
 * Built-in starter components and scenes. They only use the platform `.ui-*` kit and `--ui-*`
 * variables, so they pass the deviation checks and theme with the endpoint style kit.
 * A project copies them once ("从起步包创建") and owns them afterwards.
 */
export function starterItems(family: UiLibraryFamily): { components: UiLibraryComponentDoc[]; scenes: UiLibrarySceneDoc[] } {
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  return family === 'app'
    ? { components: clone(APP_COMPONENTS), scenes: clone(APP_SCENES) }
    : { components: clone(ADMIN_COMPONENTS), scenes: clone(ADMIN_SCENES) };
}
