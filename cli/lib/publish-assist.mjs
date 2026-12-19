// Read-only packet for publishing by hand, or with an agent in the human's own
// browser: everything to copy, per network, after the approval is verified.
// It contacts no network. "publish-log" only appends a line to the action logs.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { logAction, readActions } from './actions.mjs';
import { checkWork } from './check.mjs';
import { UNFINISHED } from './check-render.mjs';
import { sha1, sha256 } from './hash.mjs';
import { loadPlatform, FOR } from './platforms.mjs';
import { blindQaProblem } from './qa.mjs';
import { workItem } from './render.mjs';
import { loadValidators } from './schemas.mjs';

export const NETWORKS = ['youtube', 'tiktok', 'instagram', 'facebook'];
export const STATES = ['submitted', 'scheduled', 'confirmed', 'failed', 'unknown'];


// Where each network keeps its own "made with AI" disclosure. Generic labels:
// the sites rename them, so the agent looks for the closest one.
const SITE = {
  youtube: {
    site: 'YouTube Studio',
    aiLabel: 'In "Altered content", answer Yes: this project always sets the AI label. YouTube\'s own rules say which content must be marked.',
  },
  tiktok: {
    site: 'TikTok Studio',
    aiLabel: 'Turn on "AI-generated content" under "More options" (content disclosure).',
  },
  instagram: {
    site: 'Instagram on the web',
    aiLabel: 'Turn on the "AI label" (or "Add AI label") option in the advanced settings of the post.',
  },
  facebook: {
    site: 'Meta Business Suite',
    aiLabel: 'Turn on the AI-generated content label in the Reel or post options (AI info).',
  },
};

const NETWORK_NOTES = {
  youtube: [],
  tiktok: [
    'Use the short version for TikTok: if the approved video is longer than the length the channel allows there, stop and ask the human for a short cut. Do not cut or re-render it yourself.',
    'TikTok limits how many videos a day an account can post: verificar the exact number in its official help before posting; stay well under it.',
  ],
  instagram: [],
  facebook: ['Facebook Reels: at most one per hour. Check the last Reel posted before this one.'],
};

/** "#tag" with no spaces or repeated "#"; blanks and duplicates dropped. */
export function hashtags(tags = []) {
  const seen = new Set();
  for (const tag of tags) {
    const clean = String(tag).replace(/[\s#]+/g, '');
    if (clean) seen.add(`#${clean}`);
  }
  return [...seen];
}

// What the logs already say about this video on this network, under any item.
function earlierOn(projectDir, network, videoSha256) {
  // Uploads only: a reply to a comment says nothing about where the video is.
  const lines = readActions(projectDir).filter((line) => ['publish', 'browser-publish'].includes(line.action)
    && line.network === network && line.videoSha256 === videoSha256);
  let found = lines.filter((line) => ['scheduled', 'confirmed'].includes(line.state));
  // With neither, an upload whose end is not known may still be there. A failed
  // one is not.
  if (!found.length && ['submitted', 'unknown'].includes(lines.at(-1)?.state)) found = [lines.at(-1)];
  if (!found.length) return null;
  const { state, at } = found.at(-1);
  const since = lines.slice(lines.lastIndexOf(found.at(-1)) + 1).findLast((line) => ['failed', 'unknown'].includes(line.state))?.state;
  const latest = (key) => found.findLast((line) => line[key])?.[key];
  return { state, at, since: since ?? null, url: latest('url') ?? null, detail: latest('detail') ?? null };
}

/**
 * Verifies the approval, then returns what to copy for one network. Throws,
 * saying why, when anything does not match.
 */
export function publishPacket(projectDir, id, network, { env = process.env, check = checkWork, done = false } = {}) {
  if (!NETWORKS.includes(network)) throw new Error(`--assist needs one of: ${NETWORKS.join(', ')}`);
  const dir = workItem(projectDir, id);
  const validators = loadValidators();
  const readJson = (name) => {
    const file = join(dir, name);
    if (!existsSync(file)) return null;
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new Error(`work/${id}/${name} is not valid JSON`);
    }
  };

  const approval = readJson('approval.json');
  if (!approval) throw new Error(`no approval: work/${id}/approval.json is missing. Once the owner says OK it is written with "shortforge approve ${id} --by <name>"`);
  if (!validators.approval(approval) || approval.id !== id) throw new Error(`work/${id}/approval.json is not valid for this item`);
  if (!approval.platforms.includes(network)) throw new Error(`the approval does not include ${network}: approve again with --platforms <list including ${network}>`);
  if (approval.video !== 'out/video.mp4') throw new Error('approval.json: video must be "out/video.mp4"');
  const video = resolve(dir, approval.video);
  if (!video.startsWith(resolve(dir) + sep)) throw new Error('approval.json: video path leaves the work folder');
  if (!existsSync(video)) throw new Error(`the approved video is missing: work/${id}/${approval.video}`);
  const approved = readFileSync(video);
  if (sha256(approved) !== approval.videoSha256 || sha1(approved) !== approval.videoSha1) throw new Error('the video changed after approval (hash mismatch): ask the human to approve it again');

  const state = readJson('state.json');
  if (state?.step === 'discarded') throw new Error('the item was discarded');
  if (state?.blocked) throw new Error(`the item is blocked: ${state.blocked}`);

  const planFile = join(dir, 'publish-plan.json');
  if (!existsSync(planFile)) throw new Error(`work/${id}/publish-plan.json is missing. Ask the agent to prepare it using schemas/publish-plan.schema.json, run shortforge check and have the owner approve again.`);
  const planBytes = readFileSync(planFile);
  let plan;
  try {
    plan = JSON.parse(planBytes.toString('utf8'));
  } catch {
    throw new Error(`work/${id}/publish-plan.json is not valid JSON`);
  }
  if (!validators['publish-plan'](plan) || plan.id !== id) throw new Error('publish-plan.json is not valid: see "shortforge check"');
  if (approval.publishPlanSha256 !== sha256(planBytes)) {
    throw new Error('publish-plan.json is not the one the owner approved (changed after approval, or approved without it): approve again');
  }
  // The same gate as "schedule run" for a real network: a blind QA that passed for
  // this exact video, and a clean "shortforge check" for this item.
  const qa = readJson('qa-report.json');
  const unbacked = blindQaProblem(qa, id, approval.videoSha256);
  if (unbacked === 'missing') throw new Error(`no valid blind QA: work/${id}/qa-report.json is missing or invalid (run "shortforge qa-prep ${id}")`);
  if (unbacked === 'stale') throw new Error('the blind QA is of another video than the approved one (stale): run "shortforge qa-prep" and blind QA again');
  if (unbacked === 'failed') throw new Error('blind QA of the approved video did not pass: see its qa-report.json');
  // "done" logs what was already uploaded, which a later render does not change.
  const problems = check(projectDir, { env, id }).errors.filter((error) => error.startsWith(`work/${id}/`) && !(done && error.includes(UNFINISHED)));
  if (problems.length) throw new Error(`"shortforge check" fails for this item, fix these first:\n${problems.join('\n')}`);
  const post = plan.posts.find((p) => p.platform === network);
  if (!post) throw new Error(`publish-plan.json has no ${network} post`);

  const profile = loadPlatform(projectDir, FOR[network]);
  const when = post.scheduledAt ? new Date(post.scheduledAt) : null;
  return {
    earlier: earlierOn(projectDir, network, approval.videoSha256),
    id,
    network,
    site: SITE[network].site,
    video: { path: `work/${id}/${approval.video}`, sha256: approval.videoSha256 },
    approval: { by: approval.approvedBy, at: approval.approvedAt },
    qa: { verdict: qa.verdict, blind: reportedBlind(qa) },
    title: post.title,
    description: post.description ?? '',
    hashtags: hashtags(post.tags),
    visibility: post.visibility,
    schedule: when ? { local: post.scheduledAt, utc: when.toISOString() } : null,
    aiLabel: SITE[network].aiLabel,
    maxSeconds: profile.seconds.max,
    notes: NETWORK_NOTES[network],
    beforeUpload: `Open the content list of ${SITE[network].site} and look for this video by its title, or by "${approval.videoSha256.slice(0, 12)}" if you put it in the description. If it is there, do not upload it again.`,
  };
}

// Older reports can disclose a non-blind review in the checklist alone.
function reportedBlind(qa) {
  const disclosure = /\b(?:non[- ]blind|not (?:a )?blind|no (?:fue |es |era )?(?:a )?cieg[ao]s?|no fue (?:una )?revisi[oó]n ciega)\b/i;
  for (const { question, answer, evidence } of qa.checks) {
    if (disclosure.test(evidence) || (answer === 'yes' && disclosure.test(question))) return false;
    if (answer === 'no' && /\b(?:blind|cieg[ao]s?)\b/i.test(question) && !disclosure.test(question)) return false;
  }
  return qa.blind ?? null;
}

export function formatPacket(p) {
  const review = p.qa.blind === false ? 'WARNING: review was not blind'
    : p.qa.blind ? 'review reported as blind' : 'blind review not declared';
  const line = (label, value) => `${label}: ${value}`;
  const warning = p.earlier
    ? [`WARNING: ${['submitted', 'unknown'].includes(p.earlier.state) ? `an upload of this video to ${p.network} was logged as ${p.earlier.state}, so it may already be there` : `this video is already ${p.earlier.state} on ${p.network}`} (${p.earlier.at}${p.earlier.since ? `; a later line says ${p.earlier.since}` : ''}): ${p.earlier.url ?? p.earlier.detail ?? 'no link was logged'}. Look there before uploading it again.`, '']
    : [];
  return [
    ...warning,
    `Publish packet: ${p.id} on ${p.network} (${p.site}). Nothing was sent; this only prints what to copy.`,
    '',
    line('Approved video', `${p.video.path}  sha256 ${p.video.sha256}`),
    line('Approved by', `${p.approval.by} at ${p.approval.at} (hash verified against the file)`),
    line('QA and check', `passed for this video (${review})`),
    line('Visibility', p.visibility),
    line('Date and time', p.schedule ? `${p.schedule.local} (${p.schedule.utc} UTC)` : 'none in the plan: ask the human when'),
    line('AI label (always set it)', p.aiLabel),
    '',
    'Title:',
    p.title,
    '',
    'Description:',
    p.description || '(empty)',
    '',
    line('Hashtags', p.hashtags.length ? p.hashtags.join(' ') : '(none)'),
    '',
    `Before uploading: ${p.beforeUpload}`,
    ...(p.notes.length ? ['', 'Network notes:', ...p.notes.map((n) => `- ${n}`)] : []),
    '',
    'You schedule or publish only after the human says yes, in that moment.',
  ].join('\n');
}

/**
 * Appends what was done in the browser to the action logs (the same append-only
 * lines as every action). The approval must still be valid.
 */
export function logAssist(projectDir, id, network, { state, url, detail, env = process.env, check, now = new Date() } = {}) {
  if (!STATES.includes(state)) throw new Error(`--state needs one of: ${STATES.join(', ')}`);
  if (['scheduled', 'confirmed'].includes(state) && !url && !detail) throw new Error(`--state ${state} needs --url <link> or --detail <the video id shown on the network>`);
  const packet = publishPacket(projectDir, id, network, { env, check, done: true });
  logAction(projectDir, {
    who: 'assist:browser', action: 'browser-publish', network, id, state, result: state,
    url, detail, videoSha256: packet.video.sha256,
  }, now);
  return packet;
}
