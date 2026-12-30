// Reads and validates the single source: roles/ and .agents/skills/.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TARGET_LUFS } from './engine.mjs';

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

export const readConfig = (root) => {
  const file = join(root, 'shortforge.config.yaml');
  return existsSync(file) ? parse(readFileSync(file, 'utf8')) ?? {} : {};
};

export function loadModels(root) {
  return readConfig(root).models ?? {};
}

/** The loudness this channel publishes at, in LUFS. */
export function loadLoudness(root) {
  const set = readConfig(root).audio ?? {};
  if (typeof set !== 'object' || Array.isArray(set)) throw new Error('shortforge.config.yaml: audio must be a mapping, such as "audio: { lufs: -16 }"');
  const unknown = Object.keys(set).find((key) => key !== 'lufs');
  if (unknown) throw new Error(`shortforge.config.yaml: audio has an unknown setting "${unknown}" (known: lufs)`);
  const lufs = set.lufs ?? TARGET_LUFS;
  if (typeof lufs !== 'number' || !(lufs >= -30 && lufs <= -8)) throw new Error('shortforge.config.yaml: audio.lufs must be a number from -30 to -8');
  return lufs;
}

export const STILL_SECONDS = 3;

/** How long one picture may stay without moving before "check" notes it. */
export function loadStillSeconds(root) {
  const set = readConfig(root).check ?? {};
  if (typeof set !== 'object' || Array.isArray(set)) throw new Error('shortforge.config.yaml: check must be a mapping, such as "check: { stillSeconds: 3 }"');
  const unknown = Object.keys(set).find((key) => key !== 'stillSeconds');
  if (unknown) throw new Error(`shortforge.config.yaml: check has an unknown setting "${unknown}" (known: stillSeconds)`);
  const seconds = set.stillSeconds ?? STILL_SECONDS;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || !(seconds > 0)) throw new Error('shortforge.config.yaml: check.stillSeconds must be a number of seconds above 0, such as 3');
  return seconds;
}

// Loop exits for agents. A missing value falls back to the default.
export const LIMITS = { maxTurns: 4, maxRetries: 2, maxCostUsd: 5 };
const WHOLE = ['maxTurns', 'maxRetries'];
export function loadLimits(root) {
  const set = readConfig(root).limits ?? {};
  if (typeof set !== 'object' || Array.isArray(set)) throw new Error('shortforge.config.yaml: limits must be a mapping, such as "limits: { maxTurns: 4 }"');
  const limits = { ...LIMITS, ...set };
  for (const [key, value] of Object.entries(limits)) {
    if (!Object.hasOwn(LIMITS, key)) throw new Error(`shortforge.config.yaml: unknown limit "${key}" (known: ${Object.keys(LIMITS).join(', ')})`);
    if (typeof value !== 'number' || !Number.isFinite(value) || !(value > 0)) throw new Error(`shortforge.config.yaml: limits.${key} must be a number above 0`);
    if (WHOLE.includes(key) && !Number.isInteger(value)) throw new Error(`shortforge.config.yaml: limits.${key} must be a whole number`);
  }
  return limits;
}
