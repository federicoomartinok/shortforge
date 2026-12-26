# YouTube

[Back to connectors](README.md)

ShortForge uploads to your channel with **your own** Google Cloud project and
OAuth client. It ships no client ID or secret.

> **Optional. Tested against a local mock of Google's endpoints, never against
> the real API.** The first real upload will be the first time it meets YouTube.

An AI agent can walk you through this page one step at a time with the
`connect-network` skill. It never asks for your secret: you type it in your own
terminal. Read the
[connectors page](README.md) first: approval, policy, states and retries work
the same for every network.

What it does:

- **publish**: uploads a video as **private**, with the title, description and
  tags of the YouTube post in `work/<id>/publish-plan.json`.
- **reply**: sends the reply drafts of `work/<id>/replies.json`, one per comment.
- **read** comments: still with your API key, see [comments](../comments.md).

## Setup

You do this once, in your browser, at [console.cloud.google.com](https://console.cloud.google.com/).

1. **Create a project.** Any name, for example `shortforge-demo-channel`.
2. **Enable the API.** APIs & Services > Library > "YouTube Data API v3" > Enable.
3. **Consent screen.** Google Auth Platform (or "OAuth consent screen"):
   - Audience: **External**. Leave it in **Testing**.
   - Add your own Google account under **Test users**.
   - Data access: add only the scopes you will use (table below).
4. **Client.** Clients > Create client > Application type **Desktop app**. Copy
   the client ID and the client secret. Keep them out of the project and out of
   chats. Google gives every Desktop client a secret and does not treat it as
   confidential, but ShortForge keeps it in your keychain anyway.
5. **Connect**, in your own terminal (an AI agent is stopped from doing it):

   ```sh
   shortforge connect youtube --allow publish
   ```

   It asks for the client ID and secret (or reads `SHORTFORGE_YOUTUBE_CLIENT_ID`
   and `SHORTFORGE_YOUTUBE_CLIENT_SECRET`), opens Google's login page in your
   browser and waits for the answer on `http://127.0.0.1:<random port>`. The
   method is OAuth 2.0 with PKCE and a loopback redirect, the one Google
   recommends for desktop apps
   ([native apps](https://developers.google.com/identity/protocols/oauth2/native-app)).
   Choose the channel you want to use when Google asks.

Check it with `shortforge connections`. `shortforge doctor` also says where the
YouTube setup stands (`--json` for a machine-readable form, `--online` to try the
stored token once):

| `stage` | Meaning |
|---|---|
| `no-client` | Nothing connected, and no `SHORTFORGE_YOUTUBE_CLIENT_ID` set. |
| `client-ready` | A client ID is set; run `connect`. |
| `connected` | A connection is stored (and works, with `--online`). |
| `token-refused` | Google answered `invalid_grant` (in the last run, or to `--online`). |
| `token-may-have-expired` | Connected more than 7 days ago: in Testing, Google ends it. |
| `quota-cap-reached` | Today's local count is at a cap. |
| `quota-unreadable` | The local count file is corrupt; `detail` says which file to delete. |
| `keychain-locked` | The system keychain could not be read. |

It prints no secret: only whether a client ID is set, the account, the
permissions and dates. With `--online`, a refresh token Google rotates is saved
at once.

`shortforge check` fails when a file under `work/`, `memory/` or `channel/`
(git-ignored, hidden and backup files such as `.env` or `*.bak` included) holds
something shaped like a credential: a `GOCSPX-` client secret, a `ya29.` access
token, a `1//` refresh token (also URL-encoded, `1%2F%2F`), an `AIza` API key, a
GitHub token (`ghp_`, `gho_`, `ghs_`, `github_pat_`), an `sk-` API key, a PEM
private key, a `Bearer` token, or a value of 20 or more characters with no
spaces after a key like `client_secret`, `token`, `api_key`, `password` or
`auth`: random, lowercase hex, or lowercase letters. A note that only names the
field passes, as do placeholders (`your-secret-here`, `<...>`, `xxx`,
`changeme`, `example`, `required`, `redacted`, `***`) and the hashes ShortForge writes (`videoSha256`, `sha1`, `hash`, `digest`,
`checksum`, `etag`, git SHAs): hex counts only after a secret-like key. The
error never repeats the value. To change permissions, run
`shortforge disconnect youtube`, then connect again.

## Permissions and scopes

Only the scopes of the permissions you choose are asked for.

| Permission | Scopes | Why |
|---|---|---|
| `read` | `youtube.readonly` | the channel name |
| `publish` | `youtube.upload`, `youtube.readonly` | the upload, and the lookup of your uploads before any retry: `channels.list` does not accept `youtube.upload` ([channels.list](https://developers.google.com/youtube/v3/docs/channels/list)) |
| `reply` | `youtube.force-ssl` | the only scope `comments.insert` takes ([comments.insert](https://developers.google.com/youtube/v3/docs/comments/insert)); it also allows editing and deleting, which ShortForge never does |

All scopes start with `https://www.googleapis.com/auth/`.

## Publishing

Every condition of [Scheduling](README.md#scheduling) applies, plus two that hold
**whatever the policy**, `auto` included:

- `work/<id>/qa-report.json` is a passing blind QA of this exact video;
- `work/<id>/publish-plan.json` has a `youtube` post. Under `approve`, your
  approval covers that file: `shortforge approve` records its hash, so changing a
  title after approving means approving again.

```sh
shortforge approve <id> --platforms youtube --by <your name>
shortforge schedule <id> --at 2027-01-31T18:00:00-03:00 --network youtube
shortforge schedule run
```

- **Uploaded private.** ShortForge sets `privacyStatus: private` on every upload.
  It must: without it, YouTube makes the upload public
  ([revision history, 2 Nov 2026](https://developers.google.com/youtube/v3/revision_history)).
  Making it public is your step in YouTube Studio, except for the one case below.
- **A scheduled release.** If the approved plan says `"visibility": "public"`
  with a future `scheduledAt`, the upload also gets `publishAt`: YouTube keeps it
  private and makes it public at that time. That is the only way a video becomes
  public without you touching it, and only under `approve`, never `auto`.
  When you (or your agent, after your OK) run `shortforge approve`, it prints a
  `PUBLIC BY ITSELF` line with the network and the time, also in UTC. It is a
  notice, not a question: there is no code to type, and the approval is written
  when the line appears. If you do not want the release, change the plan and
  approve again before `shortforge schedule run`. Under `auto` the line appears
  too, and says that it holds if the policy goes back to `approve`: the approval
  stays, and is read again then. If the time has passed (or is
  less than a minute away) when the upload starts, the video is uploaded private
  without `publishAt`.
  YouTube allows `publishAt` only on a private video that was never published,
  and a time in the past publishes at once, so ShortForge only sends a future one
  ([videos resource](https://developers.google.com/youtube/v3/docs/videos#status.publishAt)).
- **Texts.** Title up to 100 characters (not empty), description up to 5,000
  (ShortForge counts UTF-8 bytes, the stricter reading), neither with
  `<` or `>`; tags up to 500 characters in total
  ([videos resource](https://developers.google.com/youtube/v3/docs/videos#snippet)).
  ShortForge checks these before sending and waits with the reason.
- **Resumable upload.** The video goes in one upload session. If the connection
  breaks, ShortForge asks the session how much arrived and sends only the rest
  ([resumable uploads](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol)).
  Once bytes may have left, any answer other than the created video (a refused
  or expired session, an expired token, a timeout, a lost answer) makes the
  attempt `unknown`, never `failed`: the next run looks it up first.

### The reconciliation key

Each upload carries a tag like `sf-3f2a…` (32 hex characters), made from the item
id, the video's SHA-256 and the network. Before any upload, and before any retry,
`schedule run` lists your channel's uploads (newest first) and looks for a video
whose tags include exactly that tag:

- one match: `confirmed`, and nothing is sent;
- more than one: nobody can tell which is ours, so nothing is sent and it waits
  for you; delete the extra ones in Studio and the next run finds the one left;
- a match YouTube failed to process or rejected: no video landed, so it counts
  as a clear failure and is uploaded again at once;
- none: "not there", which counts only after the whole list was read and the
  last attempt is at least 30 minutes old (the settle time), also before an
  upload that follows a `failed` one.

The settle time is skipped only when the last attempt was clearly refused
before any bytes left (for example a `400` when the upload session is opened),
or when YouTube confirmed the processing failed. Anything less certain waits,
and `unknown` never counts as published.

Why a tag: tags are not shown on the watch page, and they survive editing the
title or description and making the video public. **Do not delete the `sf-`
tag** in Studio. Without it, the lookup cannot find the video, and a lost local
record could lead to a second upload.

Whether the uploads list shows private videos to their owner is not stated in
Google's docs (verify); the tests assume it does.

## Replies

`work/<id>/replies.json` holds drafts (see [comments](../comments.md)). Send them,
in your own terminal:

```sh
shortforge connect youtube --allow reply   # once; or publish,reply
shortforge reply <id> --network youtube
```

- Under `reply: approve` (the default) it shows each comment and draft, and
  sends only the ones you confirm by typing the random code it shows. The
  comment shown is the one YouTube has (fetched by id), without invisible or
  direction characters, not the text in `replies.json`.
- The reply shown is exactly the reply sent (normalized to NFC). A draft with a
  character a reader cannot see (zero-width, direction or other format
  characters) is refused by `shortforge check` and skipped by `reply`, under
  `auto` too; the provider refuses any text whose SHA-256 is not that of the
  approved one.
- Under `reply: auto` it sends every draft without asking. Think first: drafts
  are written by an agent.
- Either way: only drafts, only to top-level comments under a video that
  `publication.json` lists for this item (any render, by its `remoteId`), never a comment
  that reads like an instruction, and at most **one reply per comment**. Before
  sending, ShortForge looks for a reply from your channel under that comment; if
  there is one, even one you wrote by hand, nothing is sent.
- The guard that stops an AI agent from running `shortforge reply` (or
  `schedule run`) reads commands; a script of its own that imports the code is
  not always caught. Under `auto` nothing else asks. It is a guardrail, not a
  security boundary ([support](../support.md)).

## Quota

Google counts quota per Cloud project, per day, and resets it at midnight Pacific
time ([quota costs](https://developers.google.com/youtube/v3/determine_quota_cost)).

| Call | Cost | Used for |
|---|---|---|
| `videos.insert` | 1 upload, in its own bucket (default 100 uploads a day) | each upload ([videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert)) |
| `channels.list`, `playlistItems.list`, `videos.list`, `comments.list`, `commentThreads.list` | 1 unit each | connecting, every lookup, reading a comment before a reply |
| `comments.insert` | 50 units | each reply |
| everything else | 10,000 units a day, by default | |

An upload used to cost about 1,600 units; Google changed that on 4 December 2025
([revision history](https://developers.google.com/youtube/v3/revision_history)).

A lookup costs about 1 unit per 25 uploads on your channel (two calls per page of
50, plus one). It stops after 1,000 uploads and then cannot tell.

ShortForge counts what it spends, in `quota-youtube.json` next to your
connections (`~/.shortforge/` or `SHORTFORGE_HOME`), and stops **before** a call
that would pass a cap, with an error that says which one. A send stopped this way
was never attempted: it stays `pending` and goes on a later run. If the file
cannot be read, ShortForge stops instead of counting from 0; delete it when no
other run is going on.

| Variable | Default |
|---|---|
| `SHORTFORGE_YOUTUBE_QUOTA_CAP` | `10000` units a day |
| `SHORTFORGE_YOUTUBE_UPLOAD_CAP` | `100` uploads a day |

It only sees its own calls. If another program uses the same project, lower the
caps.

## Limits

- File: up to 256 GiB, `video/*`
  ([videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert)).
- Uploads from an unverified API project are **no longer** forced to private
  ([revision history, 2 Nov 2026](https://developers.google.com/youtube/v3/revision_history)).
  ShortForge sends them private anyway.
- While the consent screen is **External** and **Testing**, Google's refresh
  tokens expire after **7 days**: connect again
  ([OAuth 2.0](https://developers.google.com/identity/protocols/oauth2#expiration)).
- Google keeps at most 100 refresh tokens per account and client; a new one
  silently invalidates the oldest (same page).
- "Made for kids", category, language and thumbnail are not set: do it in Studio.

## Troubleshooting

| Message | What to do |
|---|---|
| `invalid_grant` | The connection was revoked, expired (7 days in Testing) or replaced. `shortforge disconnect youtube --force`, then connect again. |
| `access_denied`, or Google says the app is not verified | Add your account as a test user of the consent screen. |
| `youtube quota cap reached` | Wait until midnight Pacific time, or raise the cap if your project has more quota. |
| `oauth2.googleapis.com answered 401 (invalid_client)` | Wrong client ID or secret, or the client is not a Desktop app. Disconnect and connect again. |
| `www.googleapis.com answered 403 (quotaExceeded)` | Google's own count says the project is out of quota. Wait for the reset. |
| `it may be on youtube … nothing is sent until a lookup settles it` | Normal after a timeout. Run `schedule run` again later. |
| `… videos on YouTube carry this upload's key` | Two uploads carry the same tag. Delete the extra ones in Studio; the next run confirms the one left. |
| `the lookup could not tell` | Look in Studio. If the video is not there, `shortforge schedule <id> --at <time> --network youtube --confirm-absent`. |
| `publish-plan.json changed after approval` | Approve again, after reading the new texts. |

## What was tested

Only against a local mock of Google's endpoints (`test/youtube.test.mjs`): the
OAuth flow, an upload interrupted and resumed, a timeout settled by a lookup with
exactly one upload, an expired session, the settle time (skipped after a clear
refusal or a failed processing, kept otherwise), several or no exact key
matches, the quota caps, refusals without
approval, with a changed video, plan or QA, `auto`, token refresh, rotation and
revocation, and replies (invisible characters refused, the text sent equal to
the text approved, a comment under an earlier render). No test or CI run contacts Google.
