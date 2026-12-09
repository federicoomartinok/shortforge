// Social networks. Interface of providers/social/<network>.mjs:
//   name, hosts[] (HTTPS hosts it may contact), clientSecret ('none'|'required'),
//   scopes { read, publish, reply } (leave out what the network cannot do),
//   authorizeParams?, scopeSeparator?, endpoints(env) -> { authorize, token, revoke, ... },
//   refresh(provider, record, env), revoke(provider, record, env),
//   account(accessToken, env) -> { name },
//   publish({ accessToken, video, id, key, visibility, env }) -> { remoteId, url }
//     key: send it as the idempotency key if the API takes one; otherwise write
//     it in the title, description or metadata, so find() can search for it.
//     Throw with error.status on an HTTP refusal.
//   find(key, { accessToken, action, env }) -> { found: true, remoteId, url },
//     { found: false } only when the network proves it is not there, or {} when
//     it cannot tell. It must work with the permissions of the action. A network
//     that cannot be searched leaves find out: a person then confirms.
//   settleMs: how long the network may take to list what it received. Without it,
//     "not found" never proves anything.
// Every action goes through cli/lib/external.mjs.
import { redact } from '../redact.mjs';
import fake from './fake.mjs';

export const PROVIDERS = [fake];
export const LEVELS = ['read', 'publish', 'reply'];

export function socialProvider(name) {
  const found = PROVIDERS.find((p) => p.name === name);
  if (!found) throw new Error(`unknown network "${redact(name ?? '')}" (known: ${PROVIDERS.map((p) => p.name).join(', ')})`);
  return found;
}
