// Reads a CSV or JSON export into rows keyed by field name.
import { readFileSync } from 'node:fs';

function parseCsv(text) {
  const rows = [[]];
  let field = '';
  let quoted = false;
  const endField = () => { rows.at(-1).push(field); field = ''; };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
    } else if (c === '"' && !field) quoted = true;
    else if (c === ',') endField();
    else if (c === '\n') { endField(); rows.push([]); } else if (c !== '\r') field += c;
  }
  if (quoted) throw new Error('CSV: a quoted field is never closed');
  endField();
  return rows.filter((row) => row.some((cell) => cell.trim()));
}

const key = (name) => String(name).trim().toLowerCase().replace(/[\s_]+/g, ' ');

/** `columns` maps a field name to the header spellings accepted for it. */
export function readRows(path, columns) {
  const text = readFileSync(path, 'utf8').replace(/^﻿/, '');
  let raw;
  if (/\.json$/i.test(path)) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('JSON export: the file is not valid JSON');
    }
    raw = Array.isArray(data) ? data : data.rows;
    if (!Array.isArray(raw)) throw new Error('JSON export: expected an array, or an object with "rows"');
  } else if (/\.csv$/i.test(path)) {
    const [header, ...lines] = parseCsv(text);
    if (!header) return [];
    raw = lines.map((line) => Object.fromEntries(header.map((name, i) => [name, line[i] ?? ''])));
  } else throw new Error('the export must be a .csv or .json file');

  return raw.map((row) => {
    const byKey = new Map(Object.entries(row ?? {}).map(([name, value]) => [key(name), value]));
    const out = {};
    for (const [field, names] of Object.entries(columns)) {
      const name = names.find((n) => String(byKey.get(n) ?? '').trim() !== '');
      if (name) out[field] = String(byKey.get(name)).trim();
    }
    return out;
  });
}
