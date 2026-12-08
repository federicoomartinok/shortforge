import { readFileSync, readdirSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const dir = new URL('../../schemas/', import.meta.url);
export const SCHEMA_NAMES = readdirSync(dir).map((f) => f.replace('.schema.json', ''));

export function loadValidators() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  return Object.fromEntries(SCHEMA_NAMES.map((name) => [
    name,
    ajv.compile(JSON.parse(readFileSync(new URL(`${name}.schema.json`, dir), 'utf8'))),
  ]));
}
