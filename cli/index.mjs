#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { approve } from './lib/approve.mjs';
import { checkWork } from './lib/check.mjs';
import { doctor } from './lib/doctor.mjs';
import { runToolEval } from './lib/eval-tool.mjs';
import { MIN_STOP_RATE, runOfflineEvals, stopRate } from './lib/eval.mjs';
import { init } from './lib/init.mjs';
import { prepareQa } from './lib/qa.mjs';
import { renderItem } from './lib/render.mjs';
import { status } from './lib/status.mjs';
import { sync, TOOLS } from './lib/sync.mjs';

const HELP = `shortforge <command> [--dir <project>]

  init [--tool <list>]        create a project (never overwrites files)
       [--memory obsidian]    wikilinked memory notes, openable as a vault
  sync --tool <list>|all      generate files for
       ${TOOLS.join(', ')}
       [--check]              only compare; exit 1 if anything is out of date
  doctor                      check the setup, the hooks and generated files
  render <id> [--tts silent|kokoro] [--voice <name>]
                              voice step, then video, sheet, cover, text boxes
  qa-prep <id>                build work/<id>/qa-input/ for blind review
  check                       validate artifacts and rendered video in work/<id>/
  approve <id> --platforms <list> --by <name>
                              the human's approval; needs an interactive terminal
  status | estado             list work items
  eval --offline              run the recorded eval cases in evals/
  eval --tool <claude|codex|gemini> [--model <name>]
                              run the script skill in that CLI (uses your account)
`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dir: { type: 'string', default: '.' },
      tool: { type: 'string' },
      all: { type: 'boolean' },
      check: { type: 'boolean' },
      offline: { type: 'boolean' },
      memory: { type: 'string' },
      tts: { type: 'string' },
      voice: { type: 'string' },
      model: { type: 'string' },
      platforms: { type: 'string' },
      by: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, id] = positionals;
  if (values.help || !command) return console.log(HELP);

  const root = resolve(values.dir);
  const tools = values.all || values.tool === 'all' ? TOOLS : (values.tool ?? '').split(',').map((t) => t.trim()).filter(Boolean);

  const runSync = (check) => {
    const r = sync(root, tools, { check });
    for (const path of r.written) console.log(`wrote    ${path}`);
    for (const path of r.removed) console.log(`removed  ${path}`);
    for (const path of r.drift) console.log(`outdated ${path}`);
    for (const path of r.conflicts) {
      console.log(`kept     ${path} (yours, not generated; move it to let sync manage it)`);
    }
    console.log(`sync: ${r.written.length} written, ${r.unchanged.length} unchanged, ${r.drift.length} outdated, ${r.conflicts.length} conflicts`);
    if (r.drift.length || r.conflicts.length) process.exitCode = 1;
  };

  switch (command) {
    case 'init': {
      const { created, kept } = init(root, { memory: values.memory });
      console.log(`init: ${created.length} files created, ${kept.length} already there`);
      if (tools.length) runSync(false);
      return;
    }
    case 'sync':
      if (!tools.length) throw new Error('sync needs --tool <list> or --all');
      return runSync(values.check);
    case 'doctor': {
      const results = doctor(root);
      for (const r of results) console.log(`${r.level.padEnd(4)} ${r.name}${r.detail ? `: ${r.detail}` : ''}`);
      if (results.some((r) => r.level === 'fail')) process.exitCode = 1;
      return;
    }
    case 'check': {
      const { items, errors, notes } = checkWork(root);
      for (const note of notes) console.log(`note: ${note}`);
      for (const error of errors) console.log(error);
      console.log(`check: ${items} work item(s), ${errors.length} error(s)`);
      if (errors.length) process.exitCode = 1;
      return;
    }
    case 'render': {
      const result = await renderItem(root, id, { tts: values.tts, voice: values.voice });
      for (const path of Object.values(result)) console.log(`wrote ${path}`);
      return;
    }
    case 'approve': {
      const platforms = (values.platforms ?? '').split(',').map((p) => p.trim()).filter(Boolean);
      console.log(`wrote ${await approve(root, id, { platforms, by: values.by })}`);
      return;
    }
    case 'qa-prep':
      console.log(`wrote ${prepareQa(root, id)}`);
      return;
    case 'status':
    case 'estado': {
      const items = status(root);
      if (!items.length) return console.log('no work items');
      for (const i of items) {
        const blocked = i.blocked ? `  BLOCKED: ${i.blocked}` : '';
        console.log(`${i.id}  ${i.step}  owner=${i.owner ?? '-'}${blocked}  [${i.artifacts.join(', ')}]`);
      }
      return;
    }
    case 'eval': {
      if (values.tool && !values.offline) {
        const result = await runToolEval(values.tool, { model: values.model });
        for (const p of result.properties) console.log(`${p.ok ? 'ok  ' : 'FAIL'} ${p.name}`);
        if (result.output) console.log(result.output);
        const passed = result.properties.filter((p) => p.ok).length;
        console.log(`eval --tool ${values.tool}: ${passed}/${result.properties.length} properties hold`);
        if (passed < result.properties.length) process.exitCode = 1;
        return;
      }
      if (!values.offline) throw new Error('eval needs --offline or --tool <claude|codex|gemini>');
      const results = runOfflineEvals(root);
      for (const r of results) {
        const label = r.ok ? (r.knownGap ? 'gap ' : 'ok  ') : 'FAIL';
        console.log(`${label} ${r.name} (expect ${r.expect})${r.ok ? '' : `\n${r.output}`}`);
      }
      const failed = results.filter((r) => !r.ok).length;
      console.log(`eval: ${results.length - failed}/${results.length} cases as expected`);
      const { stopped, traps, rate } = stopRate(results);
      console.log(`eval: traps stopped ${stopped}/${traps} (${(rate * 100).toFixed(1)} %), minimum ${MIN_STOP_RATE * 100} %`);
      if (failed || !results.length || rate < MIN_STOP_RATE) process.exitCode = 1;
      return;
    }
    default:
      throw new Error(`unknown command "${command}"\n\n${HELP}`);
  }
}

try {
  await main();
} catch (error) {
  console.error(`shortforge: ${error.message}`);
  process.exitCode = 1;
}
