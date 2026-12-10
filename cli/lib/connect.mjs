// connect, connections, disconnect. The user brings their own app credentials.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { conceal } from '../../providers/redact.mjs';
import { LEVELS, PROVIDERS, socialProvider } from '../../providers/social/index.mjs';
import { authorize } from '../../providers/social/oauth.mjs';
import { tokenStore } from '../../providers/social/store.mjs';
import { logAction } from './actions.mjs';
import { withLock } from './lock.mjs';

async function askAtTerminal(question, { hidden = false } = {}) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('this needs an interactive terminal, or --allow and the SHORTFORGE_<NETWORK>_CLIENT_ID (and _SECRET) variables');
  }
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!muted) process.stdout.write(chunk, encoding);
      done();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  try {
    const answer = terminal.question(question);
    muted = hidden;
    return (await answer).trim();
  } finally {
    muted = false;
    terminal.close();
    if (hidden) process.stdout.write('\n');
  }
}

function openInBrowser(url) {
  // Written directly: the redactor would mangle the one-time values in the URL,
  // and none of them is a credential.
  process.stdout.write(`Log in on the official page. If no browser opens, go to:\n${url}\n`);
  const [command, args] = process.platform === 'win32'
    ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

export function parseLevels(text, provider) {
  const levels = [...new Set(String(text ?? '').split(',').map((l) => l.trim().toLowerCase()).filter(Boolean))];
  if (!levels.length) throw new Error(`choose the permissions: ${LEVELS.join(', ')}`);
  for (const level of levels) {
    if (!LEVELS.includes(level)) throw new Error(`unknown permission "${level}" (known: ${LEVELS.join(', ')})`);
    if (!provider.scopes[level]?.length) throw new Error(`${provider.name} does not offer "${level}"`);
  }
  return LEVELS.filter((l) => levels.includes(l));
}

export async function connect(root, network, {
  allow, env = process.env, ask = askAtTerminal, open = openInBrowser,
  provider = socialProvider(network), store = tokenStore({ env, projectDir: root }),
} = {}) {
  if (await store.load(network)) throw new Error(`${network} is already connected: run "shortforge disconnect ${network}" first`);
  const offered = LEVELS.filter((l) => provider.scopes[l]?.length).join(', ');
  const levels = parseLevels(allow ?? await ask(`Permissions for ${network} (${offered}; comma separated): `), provider);
  const scopes = [...new Set(levels.flatMap((level) => provider.scopes[level]))];

  const prefix = `SHORTFORGE_${network.toUpperCase()}_CLIENT`;
  const clientId = env[`${prefix}_ID`]?.trim() || await ask(`Client ID of your ${network} app: `);
  if (!clientId) throw new Error('a client ID is needed: create your own app on the network (see docs/connectors/README.md)');
  let clientSecret;
  if (provider.clientSecret === 'required') {
    clientSecret = env[`${prefix}_SECRET`]?.trim() || await ask(`Client secret of your ${network} app (hidden): `, { hidden: true });
    if (!clientSecret) throw new Error(`${network} needs the client secret of your app`);
    conceal(clientSecret);
  }

  // A network whose login takes more steps (Meta: a long-lived token, a Page) brings its own.
  const tokens = await (provider.authorize ?? authorize)(provider, { clientId, clientSecret, scopes, open, env });
  const record = { refreshToken: tokens.refreshToken, clientId, clientSecret, ...tokens.keep };
  let granted;
  let where;
  try {
    if (!record.refreshToken) throw new Error(`${network} returned no refresh token, so the connection could not last`);
    const extra = (tokens.scopes ?? []).filter((s) => !scopes.includes(s));
    if (extra.length) throw new Error(`${network} granted more than was asked for (${extra.join(', ')}): not connected`);
    granted = levels.filter((level) => provider.scopes[level].every((s) => (tokens.scopes ?? scopes).includes(s)));
    if (!granted.length) throw new Error(`${network} granted none of the permissions asked for`);
    const { name } = await provider.account(tokens.accessToken, env);
    Object.assign(record, { account: name, levels: granted, connectedAt: new Date().toISOString() });
    where = await withLock(env, () => store.save(network, record));
  } catch (error) {
    // A token that is not kept must not stay valid.
    await provider.revoke(provider, { ...record, refreshToken: record.refreshToken ?? tokens.accessToken }, env).catch(() => {});
    throw error;
  }
  logAction(root, { who: 'cli', action: 'connect', network, result: 'ok', detail: `permissions: ${granted.join(', ')}` });
  return { account: record.account, levels: granted, missing: levels.filter((l) => !granted.includes(l)), where };
}

export async function connections({ root = '.', env = process.env, store = tokenStore({ env, projectDir: root }), providers = PROVIDERS } = {}) {
  const list = [];
  for (const { name } of providers) {
    const record = await store.load(name);
    list.push(record ? { network: name, account: record.account, levels: record.levels } : { network: name });
  }
  return list;
}

export async function disconnect(root, network, {
  force = false, env = process.env, provider = socialProvider(network), store = tokenStore({ env, projectDir: root }),
} = {}) {
  return withLock(env, () => revokeAndForget(root, network, { force, env, provider, store }));
}

async function revokeAndForget(root, network, { force, env, provider, store }) {
  const record = await store.load(network);
  if (!record) throw new Error(`${network} is not connected (or the keychain cannot be read)`);
  let revoked = true;
  try {
    await provider.revoke(provider, record, env);
  } catch (error) {
    logAction(root, { who: 'cli', action: 'revoke', network, result: 'failed', detail: error.message });
    if (!force) {
      throw new Error(`${network} did not revoke the token (${error.message}). It is still stored: try again, or use --force and remove the app's access on the network's site`);
    }
    revoked = false;
  }
  await store.remove(network);
  logAction(root, { who: 'cli', action: 'disconnect', network, result: 'ok', detail: revoked ? 'token revoked' : 'deleted locally, NOT revoked' });
  return { revoked };
}
