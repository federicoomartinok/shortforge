// Where the human is in a network's setup, for "shortforge doctor" and the
// connect-network skill. Read-only and offline unless `online` is set (then one
// token refresh under the connections lock; a rotated refresh token is saved,
// as Google may already have retired the old one). Never returns a secret: only whether
// a client ID is set, the account name, the permissions and dates.
import { redact } from '../../providers/redact.mjs';
import youtube from '../../providers/social/youtube.mjs';
import { tokenStore } from '../../providers/social/store.mjs';
import { readActions } from './actions.mjs';
import { withLock } from './lock.mjs';

const DAY = 24 * 60 * 60_000;
// The step of the connect-network skill to resume from.
const STEP = { 'no-client': 1, 'client-ready': 5, 'token-refused': 5, 'token-may-have-expired': 5, connected: 7 };

export async function youtubeStatus(root, {
  env = process.env, store = tokenStore({ env, projectDir: root }), provider = youtube, online = false, now = new Date(),
} = {}) {
  const status = (stage, detail, extra = {}) => ({ network: 'youtube', stage, step: STEP[stage] ?? null, detail: redact(detail), ...extra });
  let record;
  try {
    record = await store.load('youtube');
  } catch (error) {
    return status('keychain-locked', error.message);
  }
  const clientIdSet = Boolean(env.SHORTFORGE_YOUTUBE_CLIENT_ID?.trim());
  if (!record) {
    return clientIdSet
      ? status('client-ready', 'a client ID is set and nothing is connected: run "shortforge connect youtube" in your own terminal', { clientIdSet })
      : status('no-client', 'nothing is connected; ShortForge cannot see whether a Google Cloud project or client exists', { clientIdSet });
  }
  const connection = { clientIdSet, account: record.account, levels: record.levels, connectedAt: record.connectedAt };

  let quota = null;
  try {
    quota = provider.quotaStatus?.(env) ?? null;
  } catch (error) {
    // A corrupt or unreadable count file: uploads stop until it is fixed.
    return status('quota-unreadable', error.message, connection);
  }

  // What the last run said, since this connection was made.
  const since = Date.parse(record.connectedAt ?? '') || 0;
  const lines = readActions(root).filter((l) => l.network === 'youtube' && Date.parse(l.at) >= since);
  const lastRefusal = lines.findLastIndex((l) => /invalid_grant/.test(l.detail ?? ''));
  const lastSuccess = lines.findLastIndex((l) => l.state === 'confirmed' || l.result === 'ok');
  let refused = lastRefusal >= 0 && lastRefusal > lastSuccess;
  let checked = false;
  if (online) {
    try {
      await withLock(env, async () => {
        const stored = (await store.load('youtube')) ?? record;
        const tokens = await provider.refresh(provider, stored, env);
        if (tokens?.refreshToken && tokens.refreshToken !== stored.refreshToken) {
          await store.save('youtube', { ...stored, refreshToken: tokens.refreshToken });
        }
      });
      refused = false;
      checked = true;
    } catch (error) {
      if (/invalid_grant/.test(error.message)) refused = true;
      else return status('connected', `could not check the token: ${error.message}`, { ...connection, quota });
    }
  }
  if (refused) return status('token-refused', 'Google refused the stored connection (invalid_grant): disconnect with --force and connect again', { ...connection, quota });
  if (quota && Object.keys(quota.caps).some((b) => (quota.used[b] ?? 0) >= quota.caps[b])) {
    return status('quota-cap-reached', `today's count (${quota.day}, Pacific time) is at a cap`, { ...connection, quota });
  }
  if (!checked && since && now.getTime() - since > 7 * DAY) {
    return status('token-may-have-expired', 'connected more than 7 days ago: if the consent screen is in Testing, Google has ended it. "shortforge doctor --online" checks', { ...connection, quota });
  }
  return status('connected', checked ? 'the token works' : 'connected (not checked online)', { ...connection, quota });
}

export async function networkStatus(root, options = {}) {
  return { youtube: await youtubeStatus(root, options) };
}
