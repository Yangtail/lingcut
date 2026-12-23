import fs from 'node:fs';
import path from 'node:path';
import { BUILTIN_SKILLS_SOURCE, SKILLS_DIR } from './paths';
import { readPreferences, writePreferences } from './preferences';

export interface SkillItem {
  name: string;
  description: string;
  body: string;
  filePath: string;
  enabled: boolean;
  builtin: boolean;
}

export const BUILTIN_SKILL_NAMES = new Set(['rough-cut-sop', 'caption-sop', 'asset-library']);

function parseSkillMarkdown(raw: string, fallbackName: string, filePath: string, enabled: boolean): SkillItem | null {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  const name = fallbackName;
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) return null;
  let description = '';
  let body = raw;
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx <= 0) continue;
      if (line.slice(0, idx).trim() === 'description') {
        description = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
      }
    }
    body = m[2].trim();
  }
  if (!description) description = body.split(/\r?\n/)[0]?.slice(0, 100) || name;
  return {
    name,
    description,
    body,
    filePath,
    enabled,
    builtin: BUILTIN_SKILL_NAMES.has(name),
  };
}

let skillsSeeded = false;
function seedBuiltinSkillsIfNeeded() {
  if (skillsSeeded) return;
  skillsSeeded = true;
  try {
    if (!fs.existsSync(BUILTIN_SKILLS_SOURCE)) return;
    fs.mkdirSync(SKILLS_DIR, { recursive: true });
    for (const entry of fs.readdirSync(BUILTIN_SKILLS_SOURCE)) {
      const dst = path.join(SKILLS_DIR, entry);
      const src = path.join(BUILTIN_SKILLS_SOURCE, entry);
      if (!fs.existsSync(dst)) fs.cpSync(src, dst, { recursive: true });
    }
  } catch { /* 首次拷贝内置 Skill 失败时仍可使用已有目录 */ }
}

export function listSkills(): SkillItem[] {
  seedBuiltinSkillsIfNeeded();
  if (!fs.existsSync(SKILLS_DIR)) return [];
  const prefs = readPreferences();
  const out: SkillItem[] = [];
  for (const entry of fs.readdirSync(SKILLS_DIR, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length >= 32) break;
    if (entry.isSymbolicLink()) continue;
    let file: string | null = null;
    let fallbackName = '';
    if (entry.isDirectory()) {
      file = path.join(SKILLS_DIR, entry.name, 'SKILL.md');
      fallbackName = entry.name;
      if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) continue;
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      file = path.join(SKILLS_DIR, entry.name);
      fallbackName = entry.name.slice(0, -3);
    }
    if (!file) continue;
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024) continue;
    const enabled = !prefs.disabledSkills.includes(fallbackName);
    const parsed = parseSkillMarkdown(fs.readFileSync(file, 'utf8'), fallbackName, file, enabled);
    if (parsed) out.push(parsed);
  }
  return out;
}

export function listEnabledSkills(): SkillItem[] {
  return listSkills().filter((s) => s.enabled);
}

export function readEnabledSkill(name: string): SkillItem | null {
  return listEnabledSkills().find((s) => s.name === name) ?? null;
}

export function setSkillEnabled(name: string, enabled: boolean): SkillItem[] {
  const prefs = readPreferences();
  const set = new Set(prefs.disabledSkills);
  if (enabled) set.delete(name);
  else set.add(name);
  writePreferences({ disabledSkills: Array.from(set) });
  return listSkills();
}

export function saveSkill(opts: { name?: string; originalName?: string; description: string; body: string }): SkillItem[] {
  const desc = (opts.description || '自定义剪辑 Skill').replace(/\r?\n/g, ' ').trim().slice(0, 300);
  const body = (opts.body || '').trim();
  if (!body) throw new Error('Skill 正文不能为空');
  if (Buffer.byteLength(body, 'utf8') > 60 * 1024) throw new Error('Skill 正文超过大小限制（60KB）');

  const original = opts.originalName?.trim();
  if (original && /^[a-z0-9][a-z0-9-]{0,63}$/.test(original)) {
    const existing = listSkills().find((s) => s.name === original);
    if (!existing) throw new Error('未找到要修改的 Skill');
    const content = `---\nname: ${original}\ndescription: ${desc}\n---\n\n${body}\n`;
    atomicWriteText(existing.filePath, content);
    return listSkills();
  }

  const name = (opts.name || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) {
    throw new Error('Skill 英文标识需为小写字母、数字或短横线（如 my-transition-sop）');
  }
  if (listSkills().some((s) => s.name === name)) throw new Error(`已存在同名 Skill「${name}」，请换一个标识`);
  const file = path.join(SKILLS_DIR, `${name}.md`);
  const content = `---\nname: ${name}\ndescription: ${desc}\n---\n\n${body}\n`;
  atomicWriteText(file, content);
  return listSkills();
}

function atomicWriteText(file: string, content: string) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

export function deleteCustomSkill(name: string): SkillItem[] {
  if (BUILTIN_SKILL_NAMES.has(name)) throw new Error('内置 Skill 不允许删除，可以通过开关停用它');
  const found = listSkills().find((s) => s.name === name);
  if (!found) return listSkills();
  fs.unlinkSync(found.filePath);
  setSkillEnabled(name, true);
  return listSkills();
}
