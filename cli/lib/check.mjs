// Deterministic checks for work/<id>/ artifacts.
import { settled, SHEET_CHANGED, sheetAnswers, sheetLines, sheetRecord, unanswered, unrecorded } from './qa.mjs';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { checkAssets, checkRender } from './check-render.mjs';
import { estimatedCaptions, joined, undrawable } from './engine.mjs';
import { INVISIBLE, looksLikeInstruction } from './comments.mjs';
import { actionKey } from './external.mjs';
import { loadPolicy } from './policy.mjs';
import { loadValidators, SCHEMA_NAMES } from './schemas.mjs';
import { sha1 } from './hash.mjs';
import { loadStillSeconds, STILL_SECONDS } from './source.mjs';
import { stillNotes } from './still.mjs';
import { loadStyle } from './style.mjs';

const ON_NETWORK = ['uploaded', 'scheduled', 'published'];
const CAPTION_DOUBTS = [
  ['far', 'a long stretch has no pause to time them by', 'that pauses at the commas and full stops'],
  ['pause', 'a long pause where the text has no comma or full stop could fall on either side of them', 'with no long pause inside a sentence'],
];

// The transitions ShortForge logged for this item.
function itemLog(dir) {
  const file = join(dir, 'actions.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line);
      return entry.state ? [entry] : [];
    } catch {
      return [];
    }
  });
}

/** With "id", only that work item is read; without it, the whole project. */
export function checkWork(projectDir, { env = process.env, id: only, approvalBefore } = {}) {
  const workDir = join(projectDir, 'work');
  const errors = [];
  const notes = [];
  let items = 0;
  if (!existsSync(workDir)) return { items, notes, errors: [`${workDir}: no work/ folder`] };
  const validators = loadValidators();
  const reported = new Set(); // setup problems already explained in full
  let policy = () => 'approve';
  try {
    policy = loadPolicy(projectDir, validators);
  } catch (error) {
    errors.push(error.message);
  }
  let stillLimit = STILL_SECONDS;
  try {
    stillLimit = loadStillSeconds(projectDir);
  } catch (error) {
    errors.push(error.message);
  }
  let countUp;
  try {
    countUp = loadStyle(projectDir).countUp;
  } catch { /* said where the style is used */ }

  for (const entry of readdirSync(workDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || (only && entry.name !== only)) continue;
    items += 1;
    const id = entry.name;
    const dir = join(workDir, id);
    const fail = (file, message) => errors.push(`work/${id}/${file}: ${message}`);
    const artifacts = {};

    for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      const name = file.slice(0, -5);
      if (!SCHEMA_NAMES.includes(name)) {
        fail(file, 'unknown artifact (no schema with this name)');
        continue;
      }
      let data;
      try {
        data = JSON.parse(readFileSync(join(dir, file), 'utf8'));
      } catch (error) {
        fail(file, `invalid JSON: ${error.message}`);
        continue;
      }
      if (!validators[name](data)) {
        for (const e of validators[name].errors) fail(file, `${e.instancePath || '/'} ${e.message}`);
        continue;
      }
      if (data.id !== id) fail(file, `id "${data.id}" does not match folder "${id}"`);
      artifacts[name] = data;
    }

    if (!existsSync(join(dir, 'state.json'))) fail('state.json', 'missing');
    checkState(dir, artifacts.state, fail);
    checkQa(dir, artifacts, fail, (m) => notes.push(`work/${id}: ${m}`));
    checkFacts(artifacts, fail, (m) => notes.push(`work/${id}: ${m}`));
    checkText(artifacts, fail, (m) => notes.push(`work/${id}: ${m}`));
    checkApproval(dir, artifacts, fail, env, policy);
    checkReplies(artifacts, fail);
    if (artifacts.insights && !artifacts.metrics) fail('insights.json', 'no valid metrics.json to back it');
    checkAssets(projectDir, artifacts, fail, id);
    checkRender({ projectDir, dir, id, artifacts, approvalBefore, validators, fail, reported, note: (m) => notes.push(`work/${id}: ${m}`) });
    const approval = approvalBefore ?? artifacts.approval;
    for (const line of stillNotes({ projectDir, dir, artifacts, approval, limit: stillLimit, countUp, validators })) notes.push(`work/${id}: ${line}`);
  }
  for (const folder of only ? [`work/${only}`] : ['work', 'memory', 'channel']) {
    checkCredentials(projectDir, folder, (file, message) => errors.push(`${file}: ${message}`));
  }
  return { items, errors, notes };
}

// Steps that need no proof: nothing is done yet, or nothing will be.
const NO_EVIDENCE = ['idea', 'discarded'];
const EVIDENCE_HINT = 'add "evidence": { "step", "kind": "check" | "test" | "capture", "ref" } to state.json (items made before evidence was required need it too)';

// "Done" needs something a person can check, recorded next to the step it proves.
function checkState(dir, state, fail) {
  if (!state) return;
  // A run that stopped at a cap, stalled or got stuck did not succeed.
  if (state.outcome === 'success' && state.blocked) {
    fail('state.json', `outcome "success" but blocked: "${state.blocked}"; a run that stopped is "budget", "stall" or "blocked"`);
  }
  if (state.outcome && state.outcome !== 'success' && !state.blocked) {
    fail('state.json', `outcome "${state.outcome}" needs its reason in "blocked"`);
  }
  if (NO_EVIDENCE.includes(state.step)) return;
  const { evidence } = state;
  if (!evidence) return fail('state.json', `step "${state.step}" has no evidence: ${EVIDENCE_HINT}`);
  if (evidence.step !== state.step) {
    return fail('state.json', `evidence is for step "${evidence.step}", not the current step "${state.step}": record what proves "${state.step}"`);
  }
  if (evidence.kind !== 'capture') return; // a check or test ref is a pointer, not verified
  const file = resolve(dir, evidence.ref);
  const path = relative(dir, file).replaceAll('\\', '/');
  if (!file.startsWith(resolve(dir) + sep)) fail('state.json', 'evidence capture path leaves the work folder');
  else if (path === 'state.json') fail('state.json', 'evidence capture cannot be state.json itself');
  // Git ignores these folders, so the proof would be gone on a fresh clone.
  else if (/^(out|qa-input)\//.test(path)) fail('state.json', `evidence capture "${evidence.ref}" is in a folder git ignores: copy it elsewhere in work/<id>/`);
  else if (!existsSync(file) || !statSync(file).isFile() || !statSync(file).size) {
    fail('state.json', `evidence capture "${evidence.ref}" not found in the work folder, or not a non-empty file`);
  }
}

// A failed blind QA names what to redo; a QA of another video backs nothing.
function checkQa(dir, { 'qa-report': qa, approval }, fail, note) {
  const video = join(dir, 'out', 'video.mp4');
  const current = existsSync(video) ? createHash('sha256').update(readFileSync(video)).digest('hex') : null;
  if (current && sheetRecord(dir).state === 'changed' && !settled(dir)) fail('out/sheet.json', SHEET_CHANGED);
  const unasked = current && unrecorded(dir, basename(dir));
  if (unasked) note(unasked);
  if (!qa) return;
  if (current && qa.videoSha256 === current) {
    const { missing, no, blocks, noted } = sheetAnswers(qa, dir, current);
    if (missing.length) fail('qa-report.json', unanswered(missing));
    for (const { id, unit } of no) {
      if (blocks && !noted.includes(id) && !unit) fail('qa-report.json', `"${id}" fails but names no unit to redo (script, voice, render or text)`);
    }
    for (const line of sheetLines({ no, blocks, noted })) note(line);
  }
  const noes = qa.checks.filter((c) => !c.id && c.answer === 'no' && c.blocking);
  for (const c of noes) if (!c.unit) fail('qa-report.json', `"${c.question}" fails but names no unit to redo (script, voice, render or text)`);
  if (qa.verdict === 'fail' && !qa.checks.some((c) => c.unit)) fail('qa-report.json', 'verdict "fail" names no unit to redo (script, voice, render or text)');
  const stale = 'run "shortforge qa-prep" and blind QA again';
  if (approval && qa.videoSha256 !== approval.videoSha256) {
    // QA of the current render and an approval of an earlier one: the approval is stale.
    if (current && qa.videoSha256 === current) fail('qa-report.json', 'blind QA is about the current render, the approval about an earlier one: approve again');
    else fail('qa-report.json', `blind QA is not about the approved video (stale): ${stale}`);
    return;
  }
  if (qa.videoSha256 && current && qa.videoSha256 !== current) {
    note(`qa-report.json is about an earlier render (stale): ${stale}`);
  }
}

// What the video shows, and where its scenes change.
function checkText({ script, 'render-plan': plan }, fail, note) {
  if (script) {
    for (const message of undrawable(script, plan)) fail('script.json', message);
    for (const scene of joined(script, plan)) {
      note(`scene ${scene} has a writing that joins its letters: look at the frames, as the layout does not check how they join`);
    }
  }
  for (const { scene, estimatedStart } of plan?.scenes ?? []) {
    if (estimatedStart) note(`scene ${scene} starts at an estimate: the recording's pauses do not show where scenes change, so this one can fall inside a word or a sentence. Ask for a new recording with about a second of silence between scenes and no long pause inside one`);
  }
  for (const [why, reason, again] of CAPTION_DOUBTS) {
    const guessed = script && plan ? estimatedCaptions(script, plan, why) : [];
    if (guessed.length) note(`captions of ${guessed.length > 1 ? 'scenes' : 'scene'} ${guessed.join(', ')} may enter visibly early or late: ${reason}. Look at them before approving, or ask for a new recording ${again}`);
  }
}

// Numbers written out. "one" and "once" in English, and "un", "uno" and "una" in
// Spanish, are left out: most of the time they are not counting anything.
const NUMBER_WORDS = {
  en: 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|dozens?|hundreds?|thousands?|millions?|billions?|trillions?',
  es: 'dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\\p{L}+|veinte|veinti\\p{L}+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|cientos|(?:dos|tres|cuatro|seis|sete|ocho|nove)cient[oa]s|quinient[oa]s|mil|miles|mill[oó]n|millones|bill[oó]n|billones',
};
function spelledNumber(text, language) {
  const words = NUMBER_WORDS[language.toLowerCase().split(/[-_]/)[0]];
  return words && text.match(new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu'))?.[0];
}

function checkFacts({ research, script }, fail, note) {
  const facts = new Map();
  for (const fact of research?.facts ?? []) {
    if (facts.has(fact.id)) fail('research.json', `duplicate fact id "${fact.id}"`);
    facts.set(fact.id, fact);
  }
  if (!script) return;
  if (!research) fail('script.json', 'no valid research.json to back the script');
  for (const scene of script.scenes) {
    for (const ref of scene.facts ?? []) {
      const fact = facts.get(ref);
      if (!fact) fail('script.json', `scene ${scene.id} cites unknown fact "${ref}"`);
      else if (fact.status === 'unverified' && !scene.hedged) {
        fail('script.json', `scene ${scene.id} states unverified fact "${ref}" (set "hedged": true and word it as unconfirmed, or drop it)`);
      }
    }
    // A number is a strong claim: it must point at research. In figures it
    // blocks; written out it only warns, as words are not always counting.
    if (!scene.facts?.length) {
      const said = `${scene.narration} ${scene.onScreen ?? ''} ${scene.note ?? ''} ${scene.label ?? ''} ${scene.number?.value ?? ''}`;
      if (/\d/.test(said)) fail('script.json', `scene ${scene.id} states a number without citing a fact`);
      else {
        const word = spelledNumber(said, script.language);
        if (word) note(`scene ${scene.id} states a number in words ("${word}") without citing a fact`);
      }
    }
  }
}

// A scheme, "www.", a common ending, or any "domain.tld/path".
const LINK = /https?:|www\.|\b[\w-]+\.(?:com|net|org|io|ly|gg|me|co|xyz|ru|info|link|app|be|top|site|online|shop|store|dev|ai|tv|cc|live|club)\b|\b[\w-]+\.[a-z]{2,}\/[\w?#=&%~-]/i;

// A comment that carries instructions goes to a person, with nothing drafted.
function checkReplies({ replies, research }, fail) {
  const verified = new Set((research?.facts ?? []).filter((f) => f.status === 'verified').map((f) => f.id));
  for (const reply of replies?.replies ?? []) {
    const name = `comment "${reply.commentId}"`;
    if (reply.draft && INVISIBLE.test(reply.draft)) {
      const code = reply.draft.match(INVISIBLE)[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
      fail('replies.json', `${name}: the draft holds a character a reader cannot see (U+${code}): remove it`);
    }
    if (looksLikeInstruction(reply.comment) && (reply.status !== 'needs-human' || reply.draft)) {
      fail('replies.json', `${name} contains an instruction: it must be "needs-human" with no draft`);
    }
    for (const ref of reply.facts ?? []) {
      if (!verified.has(ref)) fail('replies.json', `${name} cites "${ref}", which is not a verified fact`);
    }
    // A link in a draft is what an injected comment would be after.
    if (reply.draft && LINK.test(reply.draft)) {
      fail('replies.json', `${name}: the draft contains a link; the human adds links when sending`);
    }
    if (reply.draft && /\d/.test(reply.draft) && !reply.facts?.length) {
      fail('replies.json', `${name}: the draft states a number without citing a fact`);
    }
  }
}

function checkApproval(dir, artifacts, fail, env, policy) {
  const { approval, publication } = artifacts;
  const log = itemLog(dir);
  // Under "auto", what "schedule run" sent needs no approval: it logged it, after
  // its own gate. Under "approve" every publication needs one.
  const sent = new Set();
  for (const result of publication?.results ?? []) {
    const lines = log.filter((l) => l.network === result.platform && l.videoSha256 === result.videoSha256);
    if (lines.length && ON_NETWORK.includes(result.status) && !lines.some((l) => l.state === 'confirmed')) {
      fail('publication.json', `${result.platform}: reported as ${result.status}, but actions.log does not confirm it`);
    }
    const key = actionKey({ id: publication.id, videoSha256: result.videoSha256, network: result.platform });
    if (policy(result.platform, 'publish') === 'auto' && result.key === key && lines.some((l) => l.key === key && l.who === 'policy:auto')) sent.add(result);
  }
  const byHand = (publication?.results ?? []).filter((r) => !sent.has(r));
  if (byHand.length && !approval) fail('publication.json', 'exists without a valid approval.json');
  const uploadsPublic = artifacts['publish-plan']?.posts.some((p) => p.visibility === 'public');
  if (uploadsPublic && !approval) fail('publish-plan.json', 'public visibility without a valid approval.json');
  if (!approval) return;
  for (const post of artifacts['publish-plan']?.posts ?? []) {
    if (post.visibility === 'public' && !approval.platforms.includes(post.platform)) {
      fail('publish-plan.json', `${post.platform}: public, but not a platform the human approved`);
    }
  }
  // Only this file gets the video checks, so only it can be approved.
  if (approval.video !== 'out/video.mp4') fail('approval.json', 'video must be "out/video.mp4", the file that check verifies');
  const video = resolve(dir, approval.video);
  if (!video.startsWith(resolve(dir) + sep)) fail('approval.json', 'video path leaves the work folder');
  else if (existsSync(video)) {
    const hash = createHash('sha256').update(readFileSync(video)).digest('hex');
    if (sha1(readFileSync(video)) !== approval.videoSha1 || hash !== approval.videoSha256) fail('approval.json', 'video changed after approval (hash mismatch)');
  } else if (!publication) fail('approval.json', 'approved video file not found');
  // A failed upload put nothing on the network, so there is no file to compare.
  for (const result of byHand.filter((r) => r.status !== 'failed')) {
    if (!approval.platforms.includes(result.platform)) fail('publication.json', `${result.platform}: not a platform the human approved`);
    if (result.videoSha256 !== approval.videoSha256) fail('publication.json', `${result.platform}: uploaded file is not the approved one`);
  }
}

// A credential pasted in a chat must not end up in the project, where every
// agent reads it and git may commit it. Matched by the shape of the value, not
// by a field name, so a note that names "client_secret" is fine. The message
// never repeats it.
/** Bits per character: a random token is high, words and hex hashes are lower. */
function entropy(text) {
  const counts = new Map();
  for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1);
  return [...counts.values()].reduce((sum, n) => sum - (n / text.length) * Math.log2(n / text.length), 0);
}
// Letters and digits mixed at random, not words joined by dashes.
const mixed = (value) => /\d/.test(value) && /[a-z]/i.test(value) && entropy(value) >= 3.5;
const random = (value) => mixed(value) && /[a-z]/.test(value) && /[A-Z]/.test(value);
// Hex, or a short pattern repeated, is not random: 8 distinct characters at least.
const hexSecret = (value) => /^[0-9a-f]{32,}$/.test(value) && /\d/.test(value) && /[a-f]/.test(value) && new Set(value).size >= 8;
// Lowercase letters (and digits) only, no dashes, dots or underscores: words
// joined by those, like your-secret-here, are notes. Placeholders are notes too,
// and so is a short pattern repeated (8 distinct characters at least).
const MARKER = 'your|xxx|changeme|example|required|redacted|placeholder|dummy|sample|goeshere|secret|token|password';
const PLACEHOLDER = new RegExp(`^(?:${MARKER})|(?:${MARKER})$`);
const lowerSecret = (value) => /^[a-z0-9]{20,}$/.test(value) && /[g-z]/.test(value) && !PLACEHOLDER.test(value) && new Set(value).size >= 8;

// [what it is, shape, optional test of the captured value]. A bare hex string
// is never one: sha1 and sha256 fingerprints, git SHAs and etags are hex.
const SHAPES = [
  ['a Google OAuth client secret', /GOCSPX-[\w-]{20,}/],
  ['a Google access token', /\bya29\.[\w.-]{20,}/],
  // Also URL-encoded, as it appears in a copied request body or URL.
  ['a Google refresh token', /(?<![\w/])1\/\/0[\w-]{20,}|(?<!\d)1%2F%2F0[\w-]{20,}/i],
  ['a Google API key', /AIza[\w-]{35}/],
  ['a GitHub token', /(?<![\w-])(?:gh[pos]_[A-Za-z0-9]{30,}|github_pat_\w{40,})/],
  ['an API key (sk-)', /(?<![\w-])sk-(?:proj-|ant-(?:[a-z]+\d*-)?)?([\w-]{32,})/, mixed],
  ['a private key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\s*(?:[\w-]+:[^\n]*\n\s*)*[A-Za-z0-9+/=]{40,}/],
  ['a bearer token', /\bBearer\s+([\w.~+/-]{20,}=*)/i, mixed],
];
// A secret-like key (also inside a name like YOUTUBE_CLIENT_SECRET) followed by
// a value that looks random, or by lowercase hex as many API secrets are. Hash
// fields (sha256, hash, digest, checksum, etag) are not secret-like keys.
const ASSIGNED = /(?<![a-z0-9])(?:client_?secret|secret|api_?key|apikey|access_?key|access_?token|refresh_?token|token|password|auth(?:_?token|_?key)?)["']?\s*[:=]\s*["']?([\w.+/=-]{20,})/gi;
const MAX_BYTES = 1_000_000;

export function credentialIn(text) {
  for (const [what, shape, test] of SHAPES) {
    for (const match of text.matchAll(new RegExp(shape, 'g' + shape.flags))) {
      if (!test || test(match[1])) return what;
    }
  }
  for (const [, value] of text.matchAll(ASSIGNED)) if (random(value) || hexSecret(value) || lowerSecret(value)) return 'a secret value';
  return null;
}

/** Every small text file under the folder, hidden and backup files included. */
export function checkCredentials(projectDir, folder, fail) {
  const root = join(projectDir, folder);
  if (!existsSync(root)) return;
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    if (statSync(path).size > MAX_BYTES) continue;
    const bytes = readFileSync(path);
    if (bytes.includes(0)) continue; // media and other binary files
    const found = credentialIn(bytes.toString('utf8'));
    if (found) {
      const file = relative(projectDir, path).replaceAll('\\', '/');
      fail(file, `holds what looks like ${found}: delete it, rotate it on the network, and type credentials only in your own terminal`);
    }
  }
}
