import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from './paths';

const DATA_DIR = DATA_ROOT;
fs.mkdirSync(DATA_DIR, { recursive: true });
const FILE = path.join(DATA_DIR, 'settings.json');

export interface AppPreferences {
  disabledSkills: string[];
  assetSkillPromptDone: boolean;
}

const DEFAULTS: AppPreferences = {
  disabledSkills: ['asset-library'],
  assetSkillPromptDone: false,
};

export function readPreferences(): AppPreferences {
  try {
    if (fs.existsSync(FILE)) {
      const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      return {
        disabledSkills: Array.isArray(parsed.disabledSkills) ? parsed.disabledSkills : DEFAULTS.disabledSkills,
        assetSkillPromptDone: Boolean(parsed.assetSkillPromptDone),
      };
    }
  } catch { /* 损坏时回落默认 */ }
  return { ...DEFAULTS, disabledSkills: [...DEFAULTS.disabledSkills] };
}

export function writePreferences(patch: Partial<AppPreferences>): AppPreferences {
  const next = { ...readPreferences(), ...patch };
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}
