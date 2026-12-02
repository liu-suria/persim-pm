import { passHint, takeHint } from '../../lib/storage';

/**
 * v2.13.4: shortcuts elsewhere (e.g. onboarding steps) ask the project settings page to open a given
 * section on its next mount. Kept tiny and separate so callers don't pull the lazy settings chunk.
 */
export const SETTINGS_SECTION_HINT_KEY = 'suria.settings.openSection';

export const requestSettingsSection = (section: string) => passHint(SETTINGS_SECTION_HINT_KEY, section);
export const takeSettingsSectionHint = () => takeHint(SETTINGS_SECTION_HINT_KEY);
