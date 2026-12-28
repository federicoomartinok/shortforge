// The only writer of approval.json. The owner says OK (in the chat or at the
// terminal) and whoever is working for them runs this: it records who approved
// and the hashes of the exact video that was approved. Nothing else. A video
// with no passing blind QA of its own cannot be approved.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROVIDERS as NETWORKS } from '../../providers/social/index.mjs';
import { voiceless } from './check-render.mjs';
import { checkWork } from './check.mjs';
import { sha1, sha256 } from './hash.mjs';
import { loadPolicy } from './policy.mjs';
import { blindQaProblem, reportedBlind, SHEET_CHANGED, sheetAnswers, sheetLines, unrecorded } from './qa.mjs';
import { workItem } from './render.mjs';
import { releaseTime } from './schedule.mjs';
import { loadValidators } from './schemas.mjs';

export const ALL_PLATFORMS = ['youtube', 'tiktok', 'instagram', 'facebook'];

function intendedPlatforms(dir, planBytes) {
  if (planBytes) {
    const plan = JSON.parse(planBytes.toString('utf8'));
    if (plan.posts?.length) return [...new Set(plan.posts.map((post) => post.platform))];
  }
  const idea = join(dir, 'idea.json');
  if (existsSync(idea)) {
    const { platforms } = JSON.parse(readFileSync(idea, 'utf8'));
    if (platforms?.length) return [...new Set(platforms)];
  }
  throw new Error('approve needs --platforms <list> when neither the publish plan nor the idea names a network');
}

// An unreadable policy stops "schedule run"; once fixed it may well be "approve".
function isAuto(projectDir, network) {
  try {
    return loadPolicy(projectDir)(network, 'publish') === 'auto';
  } catch {
    return false;
  }
}

// What "schedule run" will do with this approval that needs no further step: a
// public release at a set time. Under "auto" the approval is not read and every
// upload stays private, but the approval stays: back under "approve" it is read.
function publicReleases(projectDir, networks, planBytes, now) {
  if (!planBytes) return [];
  const { posts } = JSON.parse(planBytes.toString('utf8'));
  return NETWORKS.filter((n) => n.requires?.plan && networks.includes(n.name)).flatMap((n) => {
    const post = posts.find((p) => p.platform === n.name);
    // Less than a minute ahead, the upload would stay private.
    const utc = post && releaseTime(post, new Date(now.getTime() + 60_000));
    if (!utc) return [];
    const when = `${n.name} will make this video public at ${post.scheduledAt} (${utc} UTC), with no further step from you, `
      + 'if "shortforge schedule run" uploads it before then. ';
    const start = isAuto(projectDir, n.name)
      ? `PUBLIC BY ITSELF only if channel/policy.yaml goes back to "approve" (${n.name} publishing is "auto" now, which keeps it private): then, with this same approval, `
      : 'PUBLIC BY ITSELF: ';
    return [start + when
      + 'If you do not want that, set its "visibility" to "private" in publish-plan.json and approve again.'];
  });
}

const NO_QA = {
  missing: (id) => `this video has no blind review yet. Ask your agent to run the blind QA of "${id}", then approve again`,
  stale: (id) => `the blind review is of another video, not this one. Ask your agent to run the blind QA of "${id}" again, then approve again`,
  sheet: () => SHEET_CHANGED,
  incomplete: (id) => `the blind review leaves questions of the sheet unanswered. Ask your agent to run the blind QA of "${id}" again, then approve again`,
  failed: (id) => `the blind review of this video did not pass. Ask your agent to fix what work/${id}/qa-report.json names, render and review again, then approve`,
};

// null when there is no report. One that cannot be used says why: asking for
// another review without the reason can repeat the same mistake.
function readReport(dir, id) {
  const file = join(dir, 'qa-report.json');
  if (!existsSync(file)) return null;
  const invalid = (why) => new Error(`not approved: work/${id}/qa-report.json is not valid (${why}). Ask your agent to fix the report or run the blind QA again, then approve`);
  let report;
  try {
    report = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw invalid(error.message);
  }
  const validate = loadValidators()['qa-report'];
  if (!validate(report)) {
    throw invalid(validate.errors.map((e) => `${e.instancePath || '/'} ${e.message}${e.params.additionalProperty ? ` "${e.params.additionalProperty}"` : ''}`).join('; '));
  }
  return report;
}

export function approve(projectDir, id, { platforms, by, warn = console.warn, say = console.log, now = new Date() } = {}) {
  const dir = workItem(projectDir, id);
  const video = join(dir, 'out', 'video.mp4');
  if (!existsSync(video)) throw new Error(`work/${id}/out/video.mp4 is missing: run "shortforge render ${id}" first`);
  if (!by) throw new Error('approve needs --by <name of the person who said OK>');
  const plan = join(dir, 'publish-plan.json');
  const planBytes = existsSync(plan) ? readFileSync(plan) : null;
  const networks = platforms?.length ? platforms : intendedPlatforms(dir, planBytes);
  const bytes = readFileSync(video);
  const approval = {
    id, approvedBy: by, approvedAt: new Date().toISOString(), video: 'out/video.mp4',
    videoSha1: sha1(bytes), videoSha256: sha256(bytes),
    platforms: networks,
  };
  // The publish plan (titles, texts, release time) is approved with the video.
  if (planBytes) approval.publishPlanSha256 = sha256(planBytes);
  if (!loadValidators().approval(approval)) throw new Error('invalid platform: use youtube, tiktok, instagram or facebook');
  // It needs a voice before a review is worth asking for.
  const mute = voiceless(checkWork(projectDir, { id }).notes, id);
  if (mute) throw new Error(`not approved: ${mute.why ?? 'a silent draft cannot be approved: render with a real voice'}`);
  const report = readReport(dir, id);
  const unbacked = blindQaProblem(report, id, approval.videoSha256, dir);
  const said = () => sheetLines(sheetAnswers(report, dir, approval.videoSha256));
  if (unbacked) throw new Error([`not approved: ${NO_QA[unbacked](id)}`, ...(unbacked === 'failed' ? said() : [])].join('\n'));

  // Asked before the approval is written: an approved video is told nothing.
  const unasked = unrecorded(dir, id);
  const file = join(dir, 'approval.json');
  const previous = existsSync(file) ? readFileSync(file) : null;
  writeFileSync(file, `${JSON.stringify(approval, null, 2)}\n`);
  // Some findings spare a video approved before. This approval does not count as that.
  let approvalBefore = null;
  try {
    approvalBefore = JSON.parse(previous);
  } catch { /* none, or one that says nothing */ }
  const errors = checkWork(projectDir, { id, approvalBefore }).errors.filter((error) => error.startsWith(`work/${id}/`));
  if (errors.length) {
    if (previous) writeFileSync(file, previous);
    else rmSync(file);
    throw new Error(`not approved, fix these first:\n${errors.join('\n')}`);
  }
  if (unasked) warn(`NOTE: ${unasked}`);
  // A "no" that does not block, on a video of the built-in engine: still said.
  for (const line of said()) warn(`NOTE: ${line}`);
  // Said, not refused: a tool with no separate reviewer has no other way.
  if (reportedBlind(report) === false) warn('WARNING: review was not blind: the reviewer had already seen more than the video');
  for (const line of publicReleases(projectDir, networks, planBytes, now)) say(line);
  return file;
}
