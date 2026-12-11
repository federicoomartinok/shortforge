#!/usr/bin/env node
// One video, one version per network, each with its sha1. The folder of a
// video in publishing/ holds a variants.json (see publishing/_template/):
//   master  <id>.mp4         the full video; YouTube
//   small   <id>_small.mp4   under the size limit of the network (Facebook)
//   short   <id>_short.mp4   a shorter cut (TikTok)
// and the text for each network. The sha1 says which exact file was approved:
// if a file changes afterwards, `check` fails and the video needs approval again.
// It is sha1 on purpose: it only detects that a file of this channel changed, it
// is not a signature (approval.json is what authorizes, and it uses sha256), and
// channels that already run this flow store sha1 in their variants.json.
//
//   node scripts/variants.mjs write <folder>   fills in each sha1
//   node scripts/variants.mjs check <folder>   lists what is missing or changed
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const sha1 = (file) => createHash('sha1').update(readFileSync(file)).digest('hex');
const read = (folder) => JSON.parse(readFileSync(join(folder, 'variants.json'), 'utf8').replace(/^﻿/, ''));

/** What is wrong with a video folder: missing files, no sha1 yet, or a file that changed. */
export function variantProblems(folder) {
  if (!existsSync(join(folder, 'variants.json'))) return ['no variants.json'];
  const { variants = [] } = read(folder);
  if (!variants.length) return ['variants.json lists no variants'];
  const problems = [];
  for (const v of variants) {
    const label = `${v.network}/${v.role}`;
    if (!v.file || !existsSync(join(folder, v.file))) problems.push(`${label}: file ${v.file ?? '(none)'} is missing`);
    else if (!v.sha1) problems.push(`${label}: no sha1 yet (run write)`);
    else if (sha1(join(folder, v.file)) !== v.sha1) problems.push(`${label}: ${v.file} changed after its sha1 was saved`);
    if (v.text && !existsSync(join(folder, v.text))) problems.push(`${label}: text file ${v.text} is missing`);
  }
  return problems;
}

/** Saves the current sha1 of every listed file that exists. Returns how many it set. */
export function stamp(folder) {
  const data = read(folder);
  let set = 0;
  for (const v of data.variants ?? []) {
    if (v.file && existsSync(join(folder, v.file))) { v.sha1 = sha1(join(folder, v.file)); set++; }
  }
  writeFileSync(join(folder, 'variants.json'), `${JSON.stringify(data, null, 2)}\n`);
  return set;
}

if (process.argv[1] && /variants\.mjs$/.test(process.argv[1].replaceAll('\\', '/'))) {
  const [action, folder] = process.argv.slice(2);
  if (!['write', 'check'].includes(action) || !folder) {
    console.log('usage: node scripts/variants.mjs write|check <folder>');
    process.exitCode = 1;
  } else if (action === 'write') {
    console.log(`sha1 saved for ${stamp(resolve(folder))} file(s)`);
  } else {
    const problems = variantProblems(resolve(folder));
    for (const p of problems) console.log(p);
    console.log(problems.length ? `${problems.length} problem(s)` : 'variants ok');
    process.exitCode = problems.length ? 1 : 0;
  }
}
