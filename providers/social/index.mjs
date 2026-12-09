// Social networks. Interface of providers/social/<network>.mjs:
//   name, hosts[] (HTTPS hosts it may contact), clientSecret ('none'|'required'),
//   scopes { read, publish, reply } (leave out what the network cannot do),
//   authorizeParams?, scopeSeparator?, endpoints(env) -> { authorize, token, revoke, ... },
//   refresh(provider, record, env), revoke(provider, record, env),
//   account(accessToken, env) -> { name },
//   publish({ accessToken, video, id, visibility, env }) -> { remoteId, url }
import { redact } from '../redact.mjs';
import fake from './fake.mjs';

export const PROVIDERS = [fake];
export const LEVELS = ['read', 'publish', 'reply'];

export function socialProvider(name) {
  const found = PROVIDERS.find((p) => p.name === name);
  if (!found) throw new Error(`unknown network "${redact(name ?? '')}" (known: ${PROVIDERS.map((p) => p.name).join(', ')})`);
  return found;
}
