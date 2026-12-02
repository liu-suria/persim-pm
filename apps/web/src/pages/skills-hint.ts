import { passHint, takeHint } from '../lib/storage';

/** v2.14.1: ask the PM skills page to open a given prompt on its next mount (search / deep links). */
const KEY = 'suria.skills.openPrompt';

export const requestSkillsPrompt = (promptId: string) => passHint(KEY, promptId);
export const takeSkillsPromptHint = () => takeHint(KEY);
