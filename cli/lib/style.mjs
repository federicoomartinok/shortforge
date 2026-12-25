// The look every video of the channel starts from: "style" in shortforge.config.yaml.
// Only shorts-engine draws it, and what a video's own plan says wins, field by field.
import { readFileSync, statSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import Ajv2020 from 'ajv/dist/2020.js';
import { inside } from './engine.mjs';
import { sha256File } from './hash.mjs';
import { readConfig } from './source.mjs';

const CONFIG = 'shortforge.config.yaml';
// The settings a plan has too are read from its schema, so their limits stay the same.
const { captions, title, countUp } = JSON.parse(readFileSync(new URL('../../schemas/render-plan.schema.json', import.meta.url), 'utf8')).properties;
const COLOR = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    font: { type: 'string', pattern: '\\.([tT][tT][fF]|[oO][tT][fF])$' },
    size: { enum: ['small', 'normal', 'large'] },
    colors: { type: 'object', additionalProperties: false, properties: { text: COLOR, outline: COLOR, highlight: COLOR, background: COLOR } },
    entrance: { enum: ['punch', 'soft'] },
    highlightSpoken: { type: 'boolean' },
    captions, title, countUp,
  },
};
const valid = new Ajv2020({ allErrors: true, strict: false, verbose: true }).compile(SCHEMA);

/** One line per thing wrong, with the name of the field. */
function explain({ instancePath, keyword, params, message, parentSchema, data }) {
  const path = instancePath.slice(1).split('/').filter(Boolean);
  const name = ['style', ...path].join('.');
  if (keyword === 'additionalProperties') return `${name} has an unknown setting "${params.additionalProperty}" (known: ${Object.keys(parentSchema.properties).join(', ')})`;
  if (path[0] === 'colors' && path.length > 1) return `${name} must be # and six digits, in quotes, such as "#4CC9FF"${data === null ? ': without the quotes, YAML takes it as a comment' : ''}`;
  if (data === null || keyword === 'minProperties') return `${name} is empty: give it a value or take it out`;
  if (name === 'style.font') return `${name} must be a .ttf or .otf file of this project, such as fonts/MyFont.ttf`;
  if (keyword === 'enum') return `${name} must be ${params.allowedValues.join(' or ')}`;
  if (keyword === 'anyOf') return `${name} must be ${parentSchema.anyOf.map((one) => ('const' in one ? `"${one.const}"` : `a number from ${one.minimum} to ${one.maximum}`)).join(' or ')}`;
  return `${name} ${message}`;
}

/** The channel's style, or an empty one. Throws one line per setting that is wrong. */
export function loadStyle(root) {
  const style = readConfig(root).style ?? {};
  if (!valid(style)) {
    // The parts of an "anyOf" are told by its own line.
    const lines = valid.errors.filter((e) => !e.schemaPath.includes('/anyOf/')).map((e) => `${CONFIG}: ${explain(e)}`);
    throw new Error([...new Set(lines)].join('\n'));
  }
  if (style.font !== undefined) {
    let file;
    try {
      file = inside(root, style.font);
    } catch (error) {
      throw new Error(`${CONFIG}: style.font: ${error.message}. Copy the font into the project, to a real folder such as fonts/, and write that path`);
    }
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`${CONFIG}: style.font: no such file: ${style.font}`);
  }
  return style;
}

/** The part of the channel's style a video uses: what its plan ("look") does not say itself. */
export function styleFor(style, look) {
  const rest = Object.entries(style.captions ?? {}).filter(([name]) => look.captions?.[name] === undefined);
  const { captions: all, ...others } = style;
  return {
    ...Object.fromEntries(Object.entries(others).filter(([name]) => look[name] === undefined)),
    ...(rest.length ? { captions: Object.fromEntries(rest) } : {}),
  };
}

/** The same, as the report of a video keeps it: with the font's hash, as its file can change. */
export function styleRecord(style, look, root) {
  const used = styleFor(style, look);
  return { ...used, ...(used.font === undefined ? {} : { fontSha256: sha256File(inside(root, used.font)) }) };
}

/** The settings that differ between two of those records. The same font elsewhere is no change. */
export function styleChanges(before, now) {
  const flat = ({ font, fontSha256, ...rest }) => Object.fromEntries([
    ...(fontSha256 === undefined ? [] : [['font', fontSha256]]),
    ...Object.entries(rest).flatMap(([name, value]) => (value && typeof value === 'object' ? Object.entries(value).map(([key, one]) => [`${name}.${key}`, one]) : [[name, value]])),
  ]);
  const [a, b] = [flat(before), flat(now)];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((name) => !isDeepStrictEqual(a[name], b[name])).sort();
}
