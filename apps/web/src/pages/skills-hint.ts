/** v2.14.1: ask the PM skills page to open a given prompt on its next mount (search / deep links). */
const KEY = 'suria.skills.openPrompt';

export function requestSkillsPrompt(promptId: string) {
  try {
    window.sessionStorage.setItem(KEY, promptId);
  } catch {
    /* storage unavailable */
  }
}

export function takeSkillsPromptHint(): string {
  try {
    const v = window.sessionStorage.getItem(KEY) || '';
    window.sessionStorage.removeItem(KEY);
    return v;
  } catch {
    return '';
  }
}
