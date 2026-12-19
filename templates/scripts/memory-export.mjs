#!/usr/bin/env node
// Saves each agent conversation as Markdown in memory/conversations/, so a chat
// that is shortened (compacted) or closed is not lost. Open the project folder
// in Obsidian to browse them. No dependencies.
//
//   node scripts/memory-export.mjs hook             as a Claude Code hook (PreCompact, SessionEnd);
//                                                   reads the event JSON from stdin
//   node scripts/memory-export.mjs export <file>    one transcript (.jsonl) by hand
//
// A subagent's transcript (a "subagents" folder beside the session file) is saved
// too and linked from its parent. Passwords, tokens and keys are replaced by
// "[redacted]" on a best-effort basis (PEM private keys, JWTs, github_pat_/ghp_/
// ghs_ and sk- tokens, ya29. and 1// Google tokens, AKIA and AIza keys, Bearer
// values, passwords in URLs, and name=value or "name": "value" where the name
// contains token, secret, password, api key, access key or private key).
// Anything else, such as a secret in plain prose, is not caught. memory/conversations/ is in .gitignore: chats can hold private
// text, so they stay on this computer. A hook must never stop an agent, so
// this script never exits with an error in hook mode.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'memory', 'conversations');

// No open-ended prefix or suffix: both would be retried from every start position
// and take quadratic time on a long run of letters. The match starts at the keyword
// (AWS_SECRET_ACCESS_KEY: from SECRET) and the part before it is kept as it was.
const NAME = '(?:token|secret|password|passwd|passphrase|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credential)[A-Za-z0-9_-]{0,40}';
const SECRETS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, '[redacted]'],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, '[redacted]'],
  [/\b(?:github_pat|gh[pousr]|sk|pk|xox[baprs])[-_][A-Za-z0-9_-]{16,}/g, '[redacted]'],
  [/\bya29\.[A-Za-z0-9._-]{16,}/g, '[redacted]'],
  [/(?<![A-Za-z0-9/])1\/\/[A-Za-z0-9._-]{20,}/g, '[redacted]'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[redacted]'],
  [/\bAIza[A-Za-z0-9_-]{30,}/g, '[redacted]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, 'Bearer [redacted]'],
  [/(:\/\/[^\s:/@]+:)[^\s@/]+@/g, '$1[redacted]@'],
  [new RegExp(String.raw`(${NAME}|[?&]key)(["']?\s*[:=]\s*["']?)[^\s"',}&]{6,}`, 'gi'), '$1$2[redacted]'],
];
export const redact = (text) => SECRETS.reduce((t, [re, to]) => t.replace(re, to), text);

const short = (text, n = 160) => {
  const one = String(text).replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

function describeTool(block) {
  const input = block.input ?? {};
  const target = input.file_path ?? input.path ?? input.command ?? input.pattern ?? input.url ?? input.query ?? input.description ?? '';
  return `> tool \`${block.name}\`${target ? `: ${short(target)}` : ''}`;
}

/** Turns the lines of a Claude Code transcript into Markdown turns. Tool results are left out: they are long. */
export function toMarkdown(jsonl) {
  const turns = [];
  let first;
  let last;
  for (const line of jsonl.split('\n')) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!['user', 'assistant'].includes(entry.type) || !entry.message) continue;
    first ??= entry.timestamp;
    last = entry.timestamp ?? last;
    const content = entry.message.content;
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
    const parts = blocks.map((b) => (b.type === 'text' ? b.text : b.type === 'tool_use' ? describeTool(b) : '')).filter(Boolean);
    if (parts.length) turns.push(`## ${entry.type === 'user' ? 'User' : 'Agent'}\n\n${parts.join('\n\n')}`);
  }
  return { turns, first, last };
}

export function exportTranscript(file, { out = OUT, parent, name } = {}) {
  const { turns, first, last } = toMarkdown(readFileSync(file, 'utf8'));
  if (!turns.length) return null;
  const id = name ?? basename(file, '.jsonl');
  const day = (first ?? new Date().toISOString()).slice(0, 10);
  const target = join(out, ...(parent ? ['subagents'] : []), `${day}_${id.slice(0, 12)}.md`);
  const front = ['---', 'type: conversation', `session: ${id}`, `started: ${first ?? 'unknown'}`, `ended: ${last ?? 'unknown'}`,
    ...(parent ? [`parent: "[[${parent}]]"`] : []), 'tags: [conversation]', '---', ''].join('\n');
  mkdirSync(dirname(target), { recursive: true });
  const text = `${front}\n# Conversation ${id.slice(0, 12)}\n\n${redact(turns.join('\n\n'))}\n`;
  if (!existsSync(target) || readFileSync(target, 'utf8') !== text) writeFileSync(target, text);
  return target;
}

export function exportSession(transcript, options = {}) {
  const main = exportTranscript(transcript, options);
  const folder = join(dirname(transcript), basename(transcript, '.jsonl'), 'subagents');
  const saved = main ? [main] : [];
  if (main && existsSync(folder)) {
    const parent = basename(main, '.md');
    for (const f of readdirSync(folder).filter((n) => n.endsWith('.jsonl'))) {
      const sub = exportTranscript(join(folder, f), { ...options, parent });
      if (sub) saved.push(sub);
    }
  }
  return saved;
}

async function stdinJson() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text.trim() ? JSON.parse(text) : {};
}

// The last argument, so this also works when imported from `node -e`.
const mode = process.argv.slice(-1)[0] === 'hook' ? 'hook' : process.argv[2];
if (process.argv[1] && (mode === 'hook' || /memory-export\.mjs$/.test(process.argv[1].replaceAll('\\', '/')))) {
  try {
    if (mode === 'hook') {
      const event = await stdinJson();
      if (event.transcript_path && existsSync(event.transcript_path)) exportSession(event.transcript_path);
    } else if (mode === 'export' && process.argv[3]) {
      for (const f of exportSession(resolve(process.argv[3]))) console.log(f);
    } else {
      console.log('usage: node scripts/memory-export.mjs hook | export <transcript.jsonl>');
    }
  } catch (error) {
    if (mode !== 'hook') { console.error(error.message); process.exitCode = 1; }
  }
}
