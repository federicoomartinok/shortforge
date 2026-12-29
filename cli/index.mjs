#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { redact } from '../providers/redact.mjs';
import { approve } from './lib/approve.mjs';
import { doc, INSTALLATION } from './lib/docs.mjs';
import { audit } from './lib/audit.mjs';
import { connect, connections, disconnect } from './lib/connect.mjs';
import { sendReplies } from './lib/reply.mjs';
import { runDue, schedule } from './lib/schedule.mjs';
import { checkWork } from './lib/check.mjs';
import { preflight } from './lib/preflight.mjs';
import { triage } from './lib/comments.mjs';
import { importMetrics, learn, report } from './lib/metrics.mjs';
import { doctor, installed, PROJECT_CHECKS } from './lib/doctor.mjs';
import { networkStatus } from './lib/setup-status.mjs';
import { runToolEval } from './lib/eval-tool.mjs';
import { MIN_STOP_RATE, newCaseFromLesson, runOfflineEvals, stopRate } from './lib/eval.mjs';
import { init } from './lib/init.mjs';
import { prepareQa } from './lib/qa.mjs';
import { formatPacket, logAssist, publishPacket } from './lib/publish-assist.mjs';
import { renderItem } from './lib/render.mjs';
import { status } from './lib/status.mjs';
import { sync, TOOLS } from './lib/sync.mjs';

const HELP = `shortforge <command> [--dir <project>]

  init [--tool <list>]        create a project (never overwrites files)
       [--memory obsidian]    wikilinked memory notes, openable as a vault
  sync --tool <list>|all      generate files for
       ${TOOLS.join(', ')}
       [--check]              only compare; exit 1 if anything is out of date
  doctor                      check the installation (setup, hooks, generated files)
                              and whether the project is ready (profile, voice)
       [--json]               the same, as JSON (for the connect-network skill)
       [--online]             also check the stored token with one refresh
  render <id> [--tts <voice>] [--voice <name>]
       [--audio <file>]       voice step, then video, sheet, cover, text boxes.
                              --tts: "silent" or your own (tts/<voice>.mjs);
                              --audio: your own recording (see
                              ${doc('voice.md')})
       [--engine <name>]      "shorts-engine" (see ${doc('render-plan.md')})
                              or "built-in", the usual one; kept in the plan
  qa-prep <id>                build work/<id>/qa-input/ for blind review
  check                       validate artifacts and rendered video in work/<id>/
  approve <id> --by <name>    record the owner's OK: writes approval.json with the
       [--platforms <list>]   networks from publish plan, then idea, or specify the list
  publish-plan <id> --assist <network>
                              print what to copy to publish from the network's
                              own website; refuses without a valid approval.
                              Read-only, no network calls
       [--json]
  publish-log <id> --network <network> --state <state>
                              append what was done in the browser to the action
       [--url <link>] [--detail <text>]   logs (states: submitted, scheduled,
                              confirmed, failed, unknown)
  connect <network>           optional API connector, never tried against the real
                              API: log in with your own app; keeps the token in the
       [--allow read,publish,reply]   OS keychain (youtube; "fake" for tests)
  connections                 networks, accounts and granted permissions
  disconnect <network>        revoke the token and delete it
       [--force]              delete even if the network cannot revoke it
  schedule <id> --at <ISO time> --network <network>
                              ask for a publication at that time
       [--confirm-absent]     you looked and an unanswered upload is not there
  schedule run                publish what is due, if channel/policy.yaml allows
  reply <id> --network <network>
                              send the reply drafts in work/<id>/replies.json;
                              asks you for each one unless the policy is auto
  metrics import <file>       export (CSV or JSON) -> work/<id>/metrics.json
       [--platform <name>] [--date YYYY-MM-DD] [--id <id>]
       [--provider youtube-analytics --video <videoId> --since <date>]
  metrics learn <id>          append insights.json lessons to memory/lessons.md
  report [--until <date>] [--days 7]
                              weekly report in reports/
  comments triage <file>      classify and write reply DRAFTS; sends nothing
       [--platform <name>] [--id <id>] [--provider youtube --video <videoId>]
  audit [--json]              read the action logs and state files for sends
                              without approval, unknown or unconnected networks,
                              unresolved actions and stored credentials.
                              Read-only. Exit 0 clean, 1 findings, 2 cannot audit
  status | estado             list work items
  eval --offline              run the recorded eval cases in evals/
  eval new [<name>] --from-lesson <line|date> --summary <text>
                              start a case that points to a lesson in
                              memory/lessons.md (its text is not copied)
  eval --tool <claude|codex|gemini> [--model <name>] [--scenario script|lessons]
                              run a skill in that CLI (uses your account)
`;

// Nothing printed may carry a credential, whatever path it took to get here.
for (const name of ['log', 'warn', 'error']) {
  const print = console[name].bind(console);
  // The installation path is the user's own folder, never a credential: kept
  // whole, also in JSON, where its backslashes are escaped.
  const installation = [INSTALLATION, JSON.stringify(INSTALLATION).slice(1, -1)];
  console[name] = (...parts) => print(...parts.map((part) => redact(part, process.env, { keep: installation })));
}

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
      audio: { type: 'string' },
      engine: { type: 'string' },
      model: { type: 'string' },
      platforms: { type: 'string' },
      by: { type: 'string' },
      id: { type: 'string' },
      provider: { type: 'string' },
      platform: { type: 'string' },
      video: { type: 'string' },
      date: { type: 'string' },
      since: { type: 'string' },
      until: { type: 'string' },
      days: { type: 'string' },
      scenario: { type: 'string' },
      allow: { type: 'string' },
      at: { type: 'string' },
      network: { type: 'string' },
      assist: { type: 'string' },
      state: { type: 'string' },
      url: { type: 'string' },
      detail: { type: 'string' },
      force: { type: 'boolean' },
      json: { type: 'boolean' },
      online: { type: 'boolean' },
      'confirm-absent': { type: 'boolean' },
      'from-lesson': { type: 'string' },
      summary: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, id] = positionals;
  if (values.help || !command) return console.log(HELP);

  const root = resolve(values.dir);
  // PowerShell can pass a comma list as one space-separated argument.
  const toolArgs = values.tool && (command === 'init' || command === 'sync')
    ? [values.tool, ...positionals.slice(1)] : [];
  const tools = values.all || values.tool === 'all' ? TOOLS : toolArgs.flatMap((arg) => arg.split(/[,\s]+/)).filter(Boolean);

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
      const networks = await networkStatus(root, { online: values.online });
      if (results.some((r) => r.level === 'fail')) process.exitCode = 1;
      if (values.json) return console.log(JSON.stringify({ checks: results, networks }, null, 2));
      for (const r of results) console.log(`${r.level.padEnd(4)} ${r.name}${r.detail ? `: ${r.detail}` : ''}`);
      // The API connector is optional: whoever set nothing up hears nothing of it.
      for (const n of Object.values(networks).filter((n) => n.stage !== 'no-client')) {
        const level = ['connected', 'client-ready'].includes(n.stage) ? 'ok' : 'warn';
        console.log(`${level.padEnd(4)} ${n.network} (optional API, never tried against the real one): ${n.stage}${n.detail ? `: ${n.detail}` : ''}`);
      }
      const waiting = results.filter((r) => PROJECT_CHECKS.includes(r.name) && r.level !== 'ok').map((r) => r.name);
      console.log(`installation: ${installed(results) ? 'ready' : 'not ready (see the lines above)'}`);
      console.log(waiting.length ? `project: not ready yet (${waiting.join(', ')})` : 'project: ready');
      return;
    }
    case 'check': {
      const { items, errors, notes } = checkWork(root);
      const asked = await preflight(root, { say: console.log });
      errors.push(...asked.errors);
      notes.push(...asked.notes);
      for (const note of notes) console.log(`note: ${note}`);
      for (const error of errors) console.log(error);
      console.log(`check: ${items} work item(s), ${errors.length} error(s)`);
      if (errors.length) process.exitCode = 1;
      return;
    }
    case 'render': {
      let summary = [];
      const result = await renderItem(root, id, { tts: values.tts, voice: values.voice, audio: values.audio, engine: values.engine, onEnd: (lines) => { summary = lines; } });
      for (const path of Object.values(result)) console.log(`wrote ${path}`);
      for (const line of summary) console.log(line);
      return;
    }
    case 'approve': {
      const platforms = (values.platforms ?? '').split(',').map((p) => p.trim()).filter(Boolean);
      if (values.platforms !== undefined && !platforms.length) throw new Error('provide a nonempty --platforms list');
      // Printed last, so it is not lost above the other lines.
      const releases = [];
      const file = approve(root, id, { platforms, by: values.by, say: (line) => releases.push(line) });
      console.log(`wrote ${file}`);
      const { platforms: approved, publishPlanSha256 } = JSON.parse(readFileSync(file, 'utf8'));
      const source = publishPlanSha256 ? 'publish-plan.json' : 'idea.json';
      console.log(`approved for: ${approved.join(', ')}${platforms.length ? '' : ` (from ${source})`}`);
      for (const line of releases) console.log(line);
      return;
    }
    case 'connect': {
      if (!id) throw new Error('connect needs <network>');
      const r = await connect(root, id, { allow: values.allow });
      console.log(`connected ${id} as ${r.account}; permissions: ${r.levels.join(', ')}; stored in the ${r.where === 'keychain' ? 'OS keychain' : 'encrypted file'}`);
      if (r.missing.length) console.log(`not granted: ${r.missing.join(', ')}`);
      return;
    }
    case 'connections':
      for (const c of await connections({ root })) {
        console.log(c.levels ? `${c.network}  ${c.account}  [${c.levels.join(', ')}]` : `${c.network}  not connected`);
      }
      return;
    case 'disconnect': {
      if (!id) throw new Error('disconnect needs <network>');
      const { revoked } = await disconnect(root, id, { force: values.force });
      console.log(revoked ? `disconnected ${id}: token revoked and deleted` : `deleted the ${id} token here, but it was NOT revoked: remove the access on the network's site`);
      return;
    }
    case 'schedule': {
      if (id !== 'run') {
        const entry = await schedule(root, id, { at: values.at, network: values.network, confirmAbsent: values['confirm-absent'] });
        console.log(`scheduled work/${id} on ${entry.network} at ${entry.at} (policy: ${entry.policy})`);
        return console.log('It is sent by "shortforge schedule run": run it then, or from your own timer.');
      }
      const results = await runDue(root);
      for (const r of results) console.log(`${r.status}  work/${r.id}  ${r.network}  ${r.url ?? r.detail ?? ''}`);
      if (!results.length) console.log('nothing is due');
      if (results.some((r) => ['failed', 'unknown'].includes(r.status))) process.exitCode = 1;
      return;
    }
    case 'reply': {
      if (!id || !values.network) throw new Error('reply needs <id> and --network <network>');
      const results = await sendReplies(root, id, { network: values.network });
      for (const r of results) console.log(`${r.status}  ${r.commentId}  ${r.detail ?? ''}`);
      if (!results.length) console.log(`no reply drafts for ${values.network} in work/${id}/replies.json`);
      if (results.some((r) => ['failed', 'unknown'].includes(r.status))) process.exitCode = 1;
      return;
    }
    case 'publish-plan': {
      if (!values.assist) throw new Error('publish-plan needs --assist <youtube|tiktok|instagram|facebook>');
      const packet = publishPacket(root, id, values.assist);
      console.log(values.json ? JSON.stringify(packet, null, 2) : formatPacket(packet));
      return;
    }
    case 'publish-log': {
      if (!id || !values.network) throw new Error('publish-log needs <id>, --network <network> and --state <state>');
      logAssist(root, id, values.network, { state: values.state, url: values.url, detail: values.detail });
      console.log(`logged ${values.state} for work/${id} on ${values.network}`);
      return;
    }
    case 'qa-prep':
      console.log(`wrote ${prepareQa(root, id)}`);
      return;
    case 'metrics': {
      const [, action, target] = positionals;
      if (action === 'learn') {
        if (!target) throw new Error('metrics learn needs <id>');
        const added = learn(root, target);
        return console.log(`metrics learn: ${added.length} lesson(s) added to memory/lessons.md`);
      }
      if (action !== 'import') throw new Error('metrics needs "import <file>" or "learn <id>"');
      if (!target && (values.provider ?? 'file') === 'file') throw new Error('metrics import needs <file>');
      const { imported, unmatched } = await importMetrics(root, {
        provider: values.provider, id: values.id, path: target && resolve(target), platform: values.platform,
        takenAt: values.date, videoId: values.video, since: values.since, until: values.until,
      });
      for (const i of imported) console.log(`work/${i.item}/metrics.json: ${i.rows} row(s)`);
      for (const r of unmatched) console.log(`no work item for ${JSON.stringify(r.workId ?? r.title ?? r.videoId ?? '?')} (use --id)`);
      console.log(`metrics import: ${imported.length} item(s), ${unmatched.length} row(s) unmatched`);
      if (!imported.length) process.exitCode = 1;
      return;
    }
    case 'report': {
      const days = values.days === undefined ? undefined : Number(values.days);
      const result = report(root, { until: values.until, days });
      console.log(`wrote ${result.path} (${result.videos} row(s), ${result.skipped.length} left out)`);
      return;
    }
    case 'comments': {
      const [, action, target] = positionals;
      // "triage" is the only action: there is nothing that sends.
      if (action !== 'triage') throw new Error('comments only has "triage <file>"; nothing here can send a reply');
      if (!target && (values.provider ?? 'file') === 'file') throw new Error('comments triage needs <file>');
      const { items, counts, unmatched } = await triage(root, {
        provider: values.provider, id: values.id, path: target && resolve(target), platform: values.platform, videoId: values.video,
      });
      for (const i of items) console.log(`work/${i.item}/replies.json: ${i.added} new comment(s)`);
      for (const [category, n] of Object.entries(counts)) console.log(`  ${category}: ${n}`);
      if (unmatched.length) console.log(`${unmatched.length} comment(s) match no work item (use --id)`);
      console.log('Drafts only. Nothing was sent.');
      if (!items.length) process.exitCode = 1;
      return;
    }
    case 'audit': {
      let result;
      try {
        result = audit(root);
      } catch (error) {
        if (values.json) console.log(JSON.stringify({ error: error.message }, null, 2));
        else console.error(`shortforge audit: ${error.message}`);
        process.exitCode = 2;
        return;
      }
      const { items, findings } = result;
      if (findings.length) process.exitCode = 1;
      if (values.json) return console.log(JSON.stringify({ items, findings }, null, 2));
      for (const f of findings) console.log(`${f.kind.padEnd(20)} ${f.where}: ${f.message}`);
      console.log(`audit: ${items} work item(s), ${findings.length} finding(s)`);
      return;
    }
    case 'status':
    case 'estado': {
      const items = status(root);
      if (!items.length) return console.log('no work items');
      for (const i of items) {
        const blocked = i.blocked ? `  BLOCKED: ${i.blocked}` : '';
        // A run that stopped at a cap or stalled is never shown as done.
        const outcome = i.outcome ? `  ended=${i.outcome}` : '';
        console.log(`${i.id}  ${i.step}${outcome}  owner=${i.owner ?? '-'}${blocked}  [${i.artifacts.join(', ')}]`);
      }
      return;
    }
    case 'eval': {
      if (id === 'new') {
        const made = newCaseFromLesson(root, values['from-lesson'], { name: positionals[2], summary: values.summary });
        console.log(`wrote ${made}/case.json: fill in "source" (what happened, what caused it), then build the trap in work/`);
        return;
      }
      if (values.tool && !values.offline) {
        const result = await runToolEval(values.tool, { model: values.model, scenario: values.scenario });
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
