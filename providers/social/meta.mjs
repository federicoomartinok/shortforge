// What the Meta connectors share: Facebook Login with the user's own Meta app,
// the Graph API calls, the rolling 24-hour post cap and the back-off Meta asks
// for. Facebook Login (graph.facebook.com, a Page token) is the one path.
// Setup, permissions and limits: docs/connectors/facebook.md.
//   login:    https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow
//   tokens:   https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived
//   usage:    https://developers.facebook.com/docs/graph-api/overview/rate-limiting
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { conceal } from '../redact.mjs';
import { exchange, failure } from './http.mjs';
import { authorize as oauthAuthorize } from './oauth.mjs';
import { QuotaError } from './quota.mjs';

export const VERSION = 'v27.0';
export const META = {
  authorize: `https://www.facebook.com/${VERSION}/dialog/oauth`,
  token: `https://graph.facebook.com/${VERSION}/oauth/access_token`,
  graph: `https://graph.facebook.com/${VERSION}`,
};
export const HOSTS = ['www.facebook.com', 'graph.facebook.com', 'rupload.facebook.com'];
const PATHS = Object.fromEntries(Object.entries(META).map(([name, url]) => [name, new URL(url).pathname]));

// Meta's throttling codes: app, user, Page and BUC limits
// (https://developers.facebook.com/docs/graph-api/guides/error-handling).
const THROTTLED = new Set([4, 17, 32, 613, 80001, 80002]);
// Above this share of a Business Use Case budget, stop calling until it recovers.
const BUSY = 95;
const DAY_MS = 24 * 60 * 60_000;

export const local = (message) => Object.assign(new Error(message), { notSent: true });

/** A whole number from the environment, at most `max`, or the default. */
export function postCap(env, name, fallback, max) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a whole number of posts, not "${String(raw).slice(0, 20)}"`);
  if (value > max) throw new Error(`${name} is ${value}, above Meta's limit of ${max} posts in 24 hours`);
  return value;
}

/**
 * The local record of what this computer posted in the last 24 hours and of
 * any pause Meta asked for. Kept next to the connections, outside the project.
 */
export function rollingMeter({ env = process.env, network, cap, now = () => new Date() }) {
  const home = resolve(env.SHORTFORGE_HOME || join(homedir(), '.shortforge'));
  const file = join(home, `quota-${network}.json`);
  const read = () => {
    if (!existsSync(file)) return { posts: [] };
    let data;
    try {
      data = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      data = null;
    }
    if (!data || !Array.isArray(data.posts) || data.posts.some((p) => typeof p !== 'string')) {
      throw new QuotaError(`cannot read ${file}: if no other run is going on, delete it (the ${network} count then starts from 0)`);
    }
    return data;
  };
  const write = (data) => {
    if (!existsSync(home)) mkdirSync(home, { recursive: true, mode: 0o700 });
    const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(temp, JSON.stringify(data));
    renameSync(temp, file);
  };
  const recent = (data) => data.posts.filter((at) => now().getTime() - Date.parse(at) < DAY_MS);
  return {
    file,
    /** Counts one post, or throws QuotaError when it would pass the cap. */
    spend(what) {
      const data = read();
      const posts = recent(data);
      if (posts.length + 1 > cap()) {
        const next = new Date(Date.parse(posts[0]) + DAY_MS).toISOString();
        throw new QuotaError(`${network} post cap reached: ${what} would be post ${posts.length + 1} in 24 hours, and the cap is ${cap()}. The oldest leaves the window at ${next}.`);
      }
      write({ ...data, posts: [...posts, now().toISOString()] });
    },
    /** Throws QuotaError while Meta's requested pause lasts. */
    ready() {
      const { pausedUntil } = read();
      if (pausedUntil && Date.parse(pausedUntil) > now().getTime()) {
        throw new QuotaError(`Meta asked ShortForge to slow down: no ${network} call before ${pausedUntil}`);
      }
    },
    pause(minutes) {
      const data = read();
      write({ ...data, pausedUntil: new Date(now().getTime() + Math.max(1, minutes) * 60_000).toISOString() });
    },
  };
}

/**
 * Minutes to wait, from Meta's X-Business-Use-Case-Usage header, or 0. Each
 * entry gives call_count, total_cputime and total_time as a share (0-100) of
 * the budget, and estimated_time_to_regain_access in minutes once throttled.
 */
export function backoffFrom(header) {
  if (!header) return 0;
  let data;
  try {
    data = JSON.parse(header);
  } catch {
    return 0;
  }
  let wait = 0;
  for (const entries of Object.values(data ?? {})) {
    for (const e of Array.isArray(entries) ? entries : []) {
      const regain = Number(e?.estimated_time_to_regain_access) || 0;
      const busy = Math.max(...['call_count', 'total_cputime', 'total_time'].map((k) => Number(e?.[k]) || 0));
      wait = Math.max(wait, regain, busy >= BUSY ? 5 : 0);
    }
  }
  return wait;
}

/** Meta's error: the type and numeric code, never the message (it may echo input). */
function metaFailure(answer) {
  const error = failure(answer);
  const e = answer.data?.error;
  const type = typeof e?.type === 'string' && /^[A-Za-z]{1,40}$/.test(e.type) ? e.type : '';
  const code = Number.isInteger(e?.code) ? e.code : undefined;
  if (type || code !== undefined) {
    error.message = `${answer.host} answered ${answer.status} (${[type, code].filter((v) => v !== '' && v !== undefined).join(' ')})`;
    error.reason = type;
  }
  error.code = code;
  return error;
}

/**
 * The parts every Meta connector shares. base points every endpoint at a mock
 * on 127.0.0.1 (for tests); without it, only Meta's own HTTPS hosts are used.
 */
export function metaBase({ name, scopes, cap, base, callTimeoutMs = 60_000, now }) {
  const endpoints = base
    ? () => Object.fromEntries(Object.entries(PATHS).map(([key, path]) => [key, `${base.replace(/\/+$/, '')}${path}`]))
    : () => META;
  const meter = (env) => rollingMeter({ env, network: name, cap: () => cap(env), now });

  const provider = {
    name,
    loopbackOnly: Boolean(base),
    hosts: base ? [] : HOSTS,
    // Meta's code exchange takes the app secret; it stays in the keychain.
    clientSecret: 'required',
    scopes,
    scopeSeparator: ',',
    // A fixed loopback port, for an app that only accepts a registered redirect.
    loopbackPort: (env) => Number(env[`SHORTFORGE_${name.toUpperCase()}_REDIRECT_PORT`]) || 0,
    endpoints,
    meter,

    /**
     * One Graph API call with the Page token in the Authorization header. Meta's
     * usage header and throttling codes pause every later call of this network.
     */
    async graph(path, { token, env, method = 'GET', query = {}, form, body, headers = {}, timeoutMs = callTimeoutMs, url } = {}) {
      meter(env).ready();
      const target = new URL(url ?? `${endpoints(env).graph}/${path}`);
      for (const [key, value] of Object.entries(query)) if (value !== undefined) target.searchParams.set(key, value);
      const answer = await exchange(provider, target, {
        method, timeoutMs, body,
        headers: { ...headers, ...(token && { authorization: `OAuth ${token}` }) },
        ...(form && { form: Object.fromEntries(Object.entries(form).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])) }),
      });
      const wait = backoffFrom(answer.headers.get('x-business-use-case-usage'));
      if (wait) meter(env).pause(wait);
      if (answer.status < 200 || answer.status > 299) {
        const error = metaFailure(answer);
        if (THROTTLED.has(error.code) && !wait) meter(env).pause(60);
        throw error;
      }
      return answer.data ?? {};
    },

    /**
     * Facebook Login, then: a long-lived user token, the permissions Meta
     * granted, and the token of the one Page this user can create content on.
     * The Page token is what is kept (as the stored "refresh token").
     */
    async authorize(self, options) {
      const { env = process.env, clientId, clientSecret } = options;
      const short = await oauthAuthorize(self, options);
      let user = short.accessToken;
      try {
        const long = await provider.graph('oauth/access_token', {
          env, method: 'POST', url: endpoints(env).token,
          form: { grant_type: 'fb_exchange_token', client_id: clientId, client_secret: clientSecret, fb_exchange_token: user },
        });
        if (typeof long.access_token !== 'string') throw new Error('Meta returned no long-lived token');
        conceal(long.access_token);
        user = long.access_token;
        const me = await provider.graph('me', { token: user, env, query: { fields: 'id' } });
        const granted = (await provider.graph('me/permissions', { token: user, env })).data ?? [];
        const page = await provider.pickPage(user, env);
        conceal(page.access_token);
        return {
          accessToken: page.access_token,
          refreshToken: page.access_token,
          // Meta grants public_profile to every login; it is not one ShortForge asks for.
          scopes: granted.filter((p) => p?.status === 'granted' && p.permission !== 'public_profile').map((p) => String(p.permission)),
          keep: { userId: String(me.id) },
        };
      } catch (error) {
        // A login that is not kept must not stay valid.
        await provider.graph('me/permissions', { token: user, env, method: 'DELETE' }).catch(() => {});
        throw error;
      }
    },

    /** The Page to post on: the one with CREATE_CONTENT, or SHORTFORGE_<NETWORK>_PAGE_ID. */
    async pickPage(user, env) {
      const list = await provider.graph('me/accounts', { token: user, env, query: { fields: 'id,name,access_token,tasks', limit: '100' } });
      const pages = (list.data ?? []).filter((p) => typeof p?.access_token === 'string' && /^\d{1,32}$/.test(String(p.id)));
      for (const p of pages) conceal(p.access_token);
      const able = pages.filter((p) => Array.isArray(p.tasks) && p.tasks.includes('CREATE_CONTENT'));
      const wanted = env[`SHORTFORGE_${name.toUpperCase()}_PAGE_ID`]?.trim();
      const chosen = wanted ? able.filter((p) => String(p.id) === wanted) : able;
      if (chosen.length === 1) return chosen[0];
      if (wanted) throw new Error(`Page ${wanted} is not one this login can create content on`);
      if (!chosen.length) throw new Error('this login manages no Page it can create content on (the CREATE_CONTENT task)');
      throw new Error(`this login can post on ${chosen.length} Pages (${chosen.map((p) => p.id).join(', ')}): set SHORTFORGE_${name.toUpperCase()}_PAGE_ID to one and connect again`);
    },

    // A Page token made from a long-lived user token does not expire: it is
    // checked once per run, and a refusal says how to recover.
    async refresh(self, record, env) {
      try {
        await provider.graph('me', { token: record.refreshToken, env, query: { fields: 'id' } });
      } catch (error) {
        if (error.code !== 190) throw error;
        throw new Error(`Meta refused the stored ${name} connection (OAuthException 190): it was revoked, the password changed, or the app lost access. Run "shortforge disconnect ${name} --force", then connect again`);
      }
      return { accessToken: record.refreshToken };
    },

    // Removes the app's permissions for this user, with the app token
    // (app id|app secret), which does not expire as user tokens do.
    async revoke(self, record, env) {
      if (!/^\d{1,32}$/.test(record.userId ?? '')) throw new Error('the stored connection has no Meta user id to revoke');
      const appToken = `${record.clientId}|${record.clientSecret}`;
      conceal(appToken);
      await provider.graph(`${record.userId}/permissions`, { token: appToken, env, method: 'DELETE' });
    },

    async pageId(accessToken, env) {
      const me = await provider.graph('me', { token: accessToken, env, query: { fields: 'id,name' } });
      if (!/^\d{1,32}$/.test(String(me.id ?? ''))) throw new Error('Meta did not say which Page the token is for');
      return { id: String(me.id), name: String(me.name ?? 'unknown') };
    },

    async account(accessToken, env) {
      return { name: (await provider.pageId(accessToken, env)).name };
    },

    /** Counts one post against the 24-hour cap before it is logged. */
    reserve({ env }) {
      meter(env).spend('a post');
    },
  };
  return provider;
}

/** The caption with the reconciliation key on a line of its own. */
export const withKey = (text, key) => [String(text ?? '').trim(), key].filter(Boolean).join('\n\n');

/** True when the text holds the exact key as a word of its own. */
export const holdsKey = (text, key) => typeof text === 'string' && text.split(/\s+/).includes(key);
