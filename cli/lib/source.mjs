// Reads and validates the single source: roles/ and .agents/skills/.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

export const TIERS = ['small', 'medium', 'large'];
export const ACCESS = ['read-only', 'read-web', 'write-work', 'publish'];
const ROLE_FIELDS = ['name', 'description', 'tier', 'access', 'inputs', 'outputs', 'skills'];
const SKILL_FIELDS = ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'];

export function frontmatter(text, file) {
  const match = text.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error(`${file}: missing frontmatter`);
  return { data: parse(match[1]), body: match[2], raw: match[1] };
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
function checkCommon(file, data, expected) {
  if (data.name !== expected || !NAME.test(expected) || expected.length > 64) {
    throw new Error(`${file}: name must be "${expected}" (lowercase and hyphens)`);
  }
  if (!data.description || data.description.length > 1024) {
    throw new Error(`${file}: description is required (max 1024)`);
  }
}

export function loadSkills(root) {
  const dir = join(root, '.agents', 'skills');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => {
    const file = `.agents/skills/${e.name}/SKILL.md`;
    const parsed = frontmatter(readFileSync(join(root, file), 'utf8'), file);
    checkCommon(file, parsed.data, e.name);
    const extra = Object.keys(parsed.data).filter((k) => !SKILL_FIELDS.includes(k));
    if (extra.length) throw new Error(`${file}: non-portable frontmatter field(s): ${extra.join(', ')}`);
    return { name: e.name, dir: join(dir, e.name), ...parsed };
  });
}

export function loadRoles(root) {
  const dir = join(root, 'roles');
  if (!existsSync(dir)) return [];
  const skills = new Set(loadSkills(root).map((s) => s.name));
  return readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => {
    const file = `roles/${f}`;
    const { data, body } = frontmatter(readFileSync(join(root, file), 'utf8'), file);
    checkCommon(file, data, f.slice(0, -3));
    const missing = ROLE_FIELDS.filter((k) => data[k] === undefined);
    if (missing.length) throw new Error(`${file}: missing ${missing.join(', ')}`);
    if (!TIERS.includes(data.tier)) throw new Error(`${file}: tier must be one of ${TIERS.join(', ')}`);
    if (!ACCESS.includes(data.access)) throw new Error(`${file}: access must be one of ${ACCESS.join(', ')}`);
    for (const skill of data.skills) {
      if (!skills.has(skill)) throw new Error(`${file}: unknown skill "${skill}"`);
    }
    return { ...data, body: body.trim() };
  });
}

export function loadModels(root) {
  const file = join(root, 'shortforge.config.yaml');
  return existsSync(file) ? parse(readFileSync(file, 'utf8'))?.models ?? {} : {};
}
