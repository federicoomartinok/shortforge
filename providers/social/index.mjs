// Social networks. Interface of providers/social/<network>.mjs:
//   name, hosts[] (HTTPS hosts it may contact), clientSecret ('none'|'required'),
//   scopes { read, publish, reply } (leave out what the network cannot do),
//   authorizeParams?, scopeSeparator?, loopbackPort?(env), endpoints(env) -> { authorize, token, revoke, ... },
//   authorize?(provider, options) -> tokens, for a login with more steps than
//     oauth.mjs takes; tokens.keep holds extra fields to store (no secrets),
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
//   requires? { qa, plan }: checked by schedule run whatever the policy. qa: a
//     passing blind QA of this exact video. plan: a post for this network in
//     publish-plan.json, covered by the approval; publish() then also gets
//     { post, publishAt, approved } and metadata(post, { key, publishAt, video,
//     approved }) validates it (approved: a person's approval covers the plan).
//   publicAtOnce?: the network has no private upload (Instagram). schedule run
//     never sends it under "auto", and passes visibility 'public' only after
//     your approval of a plan that says public; otherwise 'private'.
//   reply?({ accessToken, parentId, text, env }) -> { remoteId }, with
//     find(key, { action: 'reply', target: parentId, ... }) to look it up.
//   An error with notSent: true was refused before anything left this computer.
// Every action goes through cli/lib/external.mjs.
import { redact } from '../redact.mjs';
import facebook from './facebook.mjs';
import fake from './fake.mjs';
import instagram from './instagram.mjs';
import youtube from './youtube.mjs';

export const PROVIDERS = [fake, youtube, facebook, instagram];
export const LEVELS = ['read', 'publish', 'reply'];

export function socialProvider(name) {
  const found = PROVIDERS.find((p) => p.name === name);
  if (!found) throw new Error(`unknown network "${redact(name ?? '')}" (known: ${PROVIDERS.map((p) => p.name).join(', ')})`);
  return found;
}
