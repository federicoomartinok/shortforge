---
name: connect-network
description: Guide the human, one step at a time, through connecting a social network account (YouTube first). Use when the human says they want to connect a network or asks why a connection does not work.
license: Apache-2.0
compatibility: Needs a terminal the human types in. The agent itself contacts no network.
metadata:
  networks: youtube
---

# Connect a network

**Goal:** `shortforge connections` lists the network with the account and the
permissions the human chose.
**Why:** connecting gives access to the human's account, so every step that
grants something is theirs. You explain, wait, and check.
The connector is optional: publishing from the browser (`publish-assist`) is the
recommended way and needs no connection.

## Limits (always)

- **Never ask for, read, paste, store or repeat a client secret or a token.**
  The human types them into their own terminal when `shortforge connect` asks.
  If they paste one in the chat anyway: do not use it, do not write it anywhere,
  do not quote it back. Tell them it is now exposed and to rotate it (for
  Google: open the client, add a new secret and delete the old one, or delete
  the client and create another; for a token: `shortforge disconnect <network>`
  and connect again), then type the new one only in their terminal.
- `connect`, `disconnect`, `schedule run` and `reply` are the
  human's. The hooks block them for you; do not look for a way around.
- You may run only read-only checks: `shortforge connections`,
  `shortforge doctor --json`, `shortforge check`, `shortforge status`.
  `doctor --online` contacts the network with the stored token: ask the human
  first.
- Do not open a browser for them or sign in anywhere.

## How to guide

1. Run `shortforge doctor --json` and read `networks.<network>`. Its `stage` tells
   you where to start (table at the end of each network). Say it in one line.
2. Give **one step** at a time: what to do, what they will see, and what success
   looks like. Then stop and wait until they say it is done or paste what they
   see (an error message is fine; a secret is not).
3. If they report an error, find it under "Errors" and give that fix only.
4. After the last step, run `shortforge connections` and `shortforge doctor --json`
   again, and say what they show.

## YouTube

Reference: https://github.com/federicoomartinok/shortforge/blob/main/docs/connectors/youtube.md. The connector is tested against a local
mock, not yet against the real API: say so if asked.

### Steps

1. **Google Cloud project.** At console.cloud.google.com, signed in with the
   Google account that owns the channel: project picker > New project, any name.
   They see the new project selected at the top.
2. **Enable YouTube Data API v3.** APIs & Services > Library > search "YouTube
   Data API v3" > Enable. They see the API's page with a "Manage" button.
3. **Consent screen.** Google Auth Platform (or "OAuth consent screen"): app
   name and their email, Audience **External**, publishing status **Testing**,
   and their own Google account under **Test users**. Under Data access add only
   what they will use: `youtube.upload` and `youtube.readonly` to publish,
   `youtube.force-ssl` to reply.
4. **Desktop client.** Clients > Create client > Application type **Desktop
   app**. Google shows a client ID and a secret. They keep that window or the
   downloaded file to themselves: not in the chat, not in the project.
5. **Connect, in their own terminal:**
   `shortforge connect youtube --allow publish` (or `publish,reply`). It asks for
   the client ID and the secret (hidden), opens Google's page in their browser and
   waits on `http://127.0.0.1:<port>`.
6. **The unverified-app warning.** Google says "Google hasn't verified this app".
   That is expected for their own app in Testing: Continue (sometimes under
   "Advanced"), pick **the channel's account**, tick the permissions, Continue.
   The browser then says "Done" and the terminal prints `connected youtube as
   <channel>`.
7. **Verify.** Run `shortforge connections`: `youtube  <channel>  [publish]`. If
   the channel is the wrong one, see "Errors".

### Errors

| They see | Fix |
|---|---|
| `accessNotConfigured`, or "YouTube Data API v3 has not been used in project" | Step 2 was missed or done in another project: enable it in the project of the client. |
| `access_denied`, or "has not completed the Google verification process" | Their account is not a test user: add it in step 3, then connect again. |
| `redirect_uri_mismatch` | The client is not a Desktop app. Create a Desktop client (step 4); a "Web application" client does not accept the loopback address. |
| The browser cannot reach `127.0.0.1`, or the terminal says it timed out | A firewall, VPN or browser policy blocks the loopback address: allow `127.0.0.1` and try again in the same computer's browser. |
| `invalid_grant` days later | In Testing, Google ends the connection after 7 days. `shortforge disconnect youtube --force`, then step 5 again. |
| `invalid_client` | Wrong client ID or secret. Disconnect and connect again with the right ones. |
| `youtube quota cap reached` or `quotaExceeded` | Wait until midnight Pacific time; caps are in https://github.com/federicoomartinok/shortforge/blob/main/docs/connectors/youtube.md. |
| `connections` shows the wrong channel | `shortforge disconnect youtube`, then step 5 and pick the right account (a Brand Account channel is chosen on Google's page). |

### Where to resume (`doctor --json`)

| `stage` | Start at |
|---|---|
| `no-client` | Step 1 (ask whether they already have a project and a Desktop client; if so, step 5) |
| `client-ready` | Step 5 |
| `keychain-locked` | Ask them to unlock their system keychain, then check again |
| `token-refused` | "invalid_grant" above |
| `token-may-have-expired` | Ask whether the consent screen is still in Testing; if so, "invalid_grant" above |
| `quota-cap-reached` | "quota" above |
| `quota-unreadable` | The local count file is corrupt: `detail` names it. If no run is going on, they delete it themselves; uploads stop until then |
| `connected` | Step 7, then the offer below |

### After connecting

Offer, do not push: a first upload of **their own** video, sent **private**. It
follows the normal flow: render, `shortforge check`, blind QA, then
they say OK and `shortforge approve <id> --by <name>` records it, then
**they** run `shortforge schedule <id> --at <time> --network youtube` and
`shortforge schedule run`. You stop at the approval gate.

## Adding a network

Add a `## <Network>` section with the same parts: Steps, Errors, Where to resume
(the stages `doctor --json` reports for it) and After connecting. Add its name to
`metadata.networks`.
