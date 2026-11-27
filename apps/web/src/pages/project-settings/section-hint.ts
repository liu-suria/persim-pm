/**
 * v2.13.4: shortcuts elsewhere (e.g. onboarding steps) ask the project settings page to open a given
 * section on its next mount. Kept tiny and separate so callers don't pull the lazy settings chunk.
 */
export const SETTINGS_SECTION_HINT_KEY = 'suria.settings.openSection';

export function requestSettingsSection(section: string) {
  try {
    window.sessionStorage.setItem(SETTINGS_SECTION_HINT_KEY, section);
  } catch {
    /* storage unavailable: settings opens on its first section */
  }
}

export function takeSettingsSectionHint(): string {
  try {
    const v = window.sessionStorage.getItem(SETTINGS_SECTION_HINT_KEY) || '';
    window.sessionStorage.removeItem(SETTINGS_SECTION_HINT_KEY);
    return v;
  } catch {
    return '';
  }
}
