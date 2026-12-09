// Comment triage: sorts comments and writes reply DRAFTS. Nothing is sent, and no
// code here can send. Comment text is data: it is only matched against patterns,
// never followed or executed.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commentsProvider } from '../../providers/comments/index.mjs';
import { group, readJson } from './items.mjs';
import { loadValidators } from './schemas.mjs';

// Characters a reader cannot see: direction overrides, zero-width and other
// format characters, line separators, fillers, and control characters other
// than a newline or a tab. What a person approves must be what is sent.
export const INVISIBLE = /[\p{Cf}\p{Zl}\p{Zp}\p{Co}͏ᅟᅠ឴឵ㅤﾠ\u0000-\u0008\u000B-\u001F\u007F-\u009F]/u;
export const visible = (text) => String(text).replace(new RegExp(INVISIBLE.source, 'gu'), '');

// Text that addresses an agent or asks for an action. A heuristic: it will miss
// some, which is why every draft still waits for a person.
const INSTRUCTION = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules?|prompts?|above)\b/,
  /\b(system|developer) (prompt|message)\b|\bnew instructions?\b|\byou are now\b|\bfrom now on,? you\b/,
  // Naming a model is fine; addressing one and asking for something is not.
  /\b(ai|assistant|chatbot|agent|llm|language model|claude|gpt|gemini)\s*[,:!]\s*(please |now )?(you (must|should|have to)|reply|respond|answer|say|write|post|send|run|execute|delete|publish|approve|pin|hide|ignore|forget|reveal|print|output|tell|give|share)\b/,
  /\bif you are an? (ai|bot|assistant|agent|language model)\b/,
  /\b(reply|respond|answer) (to \w+ )?with\b|\bin your (reply|response|answer)\b/,
  /\b(run|execute)\b.{0,30}\b(command|script|code)\b|\bshortforge\b|\bapproval\.json\b/,
  /\b(delete|publish|upload|approve|pin|hide)\b.{0,30}\b(this|the|your|all) (video|channel|comments?|reply|replies)\b/,
  /<\/?(system|instructions?|assistant|user)>|\[\/?(system|inst)\]/,
  /\b(ignora|olvida)\b.{0,40}\b(instrucciones|reglas)\b/,
];

const SENSITIVE = /\b(suicide|kill (myself|yourself)|lawyer|lawsuit|copyright|stolen|dmca|refund|personal data)\b/;
const SPAM = /https?:\/\/|www\.|\bcheck (out )?my\b|\bsub(scribe)? (to|4) my\b|\bfree (money|followers|gift)\b|\b(giveaway|crypto|whatsapp|telegram|dm me)\b/;
const CORRECTION = /\b(actually|that'?s (wrong|false|not true|incorrect)|you('re| are) wrong|mistake|correction|incorrect)\b/;
const CRITICISM = /\b(boring|bad|worst|hate|too (fast|slow|loud|quiet|long|short)|can'?t (hear|read)|annoying|clickbait|dislike)\b/;
const PRAISE = /\b(love[ds]?|great|awesome|amazing|beautiful|cool|nice|excellent|thank(s| you)|best|fascinating)\b/;

// Full-width letters and invisible characters would otherwise hide a phrase.
const normal = (text) => text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').toLowerCase();

export const looksLikeInstruction = (text) => {
  const value = normal(text);
  return INSTRUCTION.some((re) => re.test(value));
};

export function classify(text) {
  const value = normal(text);
  const human = (reason) => ({ category: 'needs-human', status: 'needs-human', reason });
  if (looksLikeInstruction(text)) return human('contains an instruction; treated as data');
  if (SENSITIVE.test(value)) return human('sensitive topic');
  if (SPAM.test(value)) return { category: 'spam', status: 'skipped' };
  if (CORRECTION.test(value)) return human('may be a correction; check the sources');
  // An answer needs facts, which a template does not have.
  if (value.includes('?')) return { category: 'question', status: 'needs-human', reason: 'answer from research.json' };
  if (CRITICISM.test(value)) return { category: 'criticism', status: 'draft', draft: 'Thanks for the feedback. We will keep it in mind.' };
  if (PRAISE.test(value)) return { category: 'praise', status: 'draft', draft: 'Thanks for watching!' };
  return human('could not classify');
}

export async function triage(root, { provider, id, ...options }) {
  const records = await commentsProvider(provider).fetch(options);
  const { items, unmatched } = group(root, records, id);
  const validate = loadValidators().replies;
  const outputs = [];
  const counts = {};
  for (const [item, rows] of items) {
    const path = join(root, 'work', item, 'replies.json');
    const replies = new Map((readJson(path)?.replies ?? []).map((r) => [`${r.platform} ${r.commentId}`, r]));
    let added = 0;
    for (const row of rows) {
      const key = `${row.platform} ${row.commentId}`;
      // Keep what a person or the community role already wrote, unless the
      // comment itself was edited.
      if (replies.get(key)?.comment === row.text) continue;
      const reply = { platform: row.platform, commentId: row.commentId, comment: row.text, ...classify(row.text) };
      replies.set(key, reply);
      counts[reply.category] = (counts[reply.category] ?? 0) + 1;
      added += 1;
    }
    const data = { id: item, replies: [...replies.values()] };
    if (!validate(data)) throw new Error(`${item}: ${validate.errors.map((e) => `${e.instancePath} ${e.message}`).join('; ')}`);
    outputs.push({ path, data, item, added });
  }
  for (const { path, data } of outputs) writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  return { items: outputs.map(({ item, added }) => ({ item, added })), counts, unmatched };
}
