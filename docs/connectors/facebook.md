# Facebook

[Back to connectors](README.md)

ShortForge uploads Reels to a Facebook Page with **your own** Meta app and
Facebook Login. It ships no app ID or secret.

> **Tested only against a local mock of Meta's Graph API, never against a real
> account or a real Meta app.** The first real upload will be the first time it
> meets Facebook. Points marked **(verificar)** are not settled by Meta's docs
> and must be checked on a real account before relying on them.

Read the [connectors page](README.md) first: approval, policy, states and
retries work the same for every network.

What it does:

- **publish**: uploads a video to your Page as a **draft** Reel, with the text
  of the `facebook` post in `work/<id>/publish-plan.json`. It never publishes:
  making the draft public is your step in Meta Business Suite.

It does not read comments or reply.

## Setup

You do this once, in your browser, at
[developers.facebook.com](https://developers.facebook.com/apps/).

1. **Create an app.** Use case: Facebook Login (business). Any name.
2. **Your role.** Use the app with the Facebook account that manages the Page.
   With **Standard Access**, an app can use these permissions for people who
   have a role on the app (administrator, developer or tester) without App
   Review, which is enough for your own Page
   ([access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels)).
   Whether an app left in **development mode** is enough for these calls:
   **(verificar)**.
3. **Facebook Login settings.** Add the redirect URI ShortForge uses:
   `http://127.0.0.1:<port>/callback`. ShortForge picks a random port by
   default; whether Meta accepts a loopback redirect on any port without
   registering it is **(verificar)**. If Meta refuses the redirect, choose a
   port, register `http://127.0.0.1:<port>/callback`, and set
   `SHORTFORGE_FACEBOOK_REDIRECT_PORT=<port>` before connecting.
4. **App ID and secret.** App settings > Basic. Keep both out of the project
   and out of chats. Unlike Google's desktop clients, a Meta **app secret is
   confidential**: whoever has it can act as your app. If it leaks, reset it
   there.
5. **Connect**, in your own terminal (an AI agent is stopped from doing it):

   ```sh
   shortforge connect facebook --allow publish
   ```

   It asks for the app ID and secret (or reads `SHORTFORGE_FACEBOOK_CLIENT_ID`
   and `SHORTFORGE_FACEBOOK_CLIENT_SECRET`), opens Facebook's login page and
   waits for the answer on `http://127.0.0.1`. Choose the Page when Facebook
   asks.

Check it with `shortforge connections`.

### What connect does

1. Facebook Login with a loopback redirect
   ([manual login flow](https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow)).
   ShortForge also sends a PKCE challenge; whether Facebook Login checks it is
   **(verificar)**: the app secret is sent with the code either way.
2. The short-lived user token is exchanged for a **long-lived** one
   (`grant_type=fb_exchange_token`), and the Page token is read from
   `GET /me/accounts`. A Page token obtained from a long-lived user token has no
   expiry date
   ([long-lived tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived)).
   ShortForge sends the exchange as a POST body, so the secret is never in a URL;
   Meta's docs show a GET with query parameters, and that the endpoint takes
   the same fields as a POST body is **(verificar)**.
3. `GET /me/permissions` must list only what was asked (Meta adds
   `public_profile` to every login; it is ignored). Anything more and
   ShortForge revokes the login and does not connect.
4. The Page is the one whose `tasks` include `CREATE_CONTENT`. If you manage
   several, set `SHORTFORGE_FACEBOOK_PAGE_ID` to the one to use.

What is kept, in the system keychain: the Page token, the app ID and secret,
your Meta user id (to revoke), the Page name and the permissions. The user
tokens are never saved.

## Permissions

| Permission | Why |
|---|---|
| `pages_show_list` | find the Page you manage (`/me/accounts`) |
| `pages_read_engagement` | read the Page and its reels: the lookup before any retry |
| `pages_manage_posts` | upload the Reel |

Nothing else is asked for
([permissions reference](https://developers.facebook.com/docs/permissions)).
If your Page is owned through a Business Manager, Meta may also require
`business_management`: **(verificar)**. ShortForge does not ask for it.

The Page token must come from a person who can perform the `CREATE_CONTENT`
task on the Page
([Reels publishing](https://developers.facebook.com/docs/video-api/guides/reels-publishing)).

## Publishing

Every condition of [Scheduling](README.md#scheduling) applies, plus two that hold
**whatever the policy**, `auto` included:

- `work/<id>/qa-report.json` is a passing blind QA of this exact video;
- `work/<id>/publish-plan.json` has a `facebook` post. Under `approve`, your
  approval covers that file.

```sh
shortforge approve <id> --platforms facebook --by <your name>
shortforge schedule <id> --at 2027-01-31T18:00:00-03:00 --network facebook
shortforge schedule run
```

The calls, from Meta's
[Reels publishing guide](https://developers.facebook.com/docs/video-api/guides/reels-publishing)
(Graph API v27.0):

1. `POST /{page-id}/video_reels` with `upload_phase=start`: Facebook answers
   with a `video_id` and an `upload_url`.
2. The bytes go to `https://rupload.facebook.com/video-upload/{video-id}`, with
   the headers `Authorization: OAuth <Page token>`, `offset: 0` and
   `file_size`.
3. `GET /{video-id}?fields=status`: an upload Facebook could not read stops here.
4. `POST /{page-id}/video_reels` with `upload_phase=finish`, the `video_id`,
   **`video_state=DRAFT`**, the description and `is_ai_generated`.

- **Always a draft.** Meta also offers `PUBLISHED` and `SCHEDULED`; ShortForge
  sends neither, whatever the plan's `visibility` or `scheduledAt` says. A
  public post cannot be undone; you publish the draft yourself.
- **Nothing is visible before step 4.** A refusal up to there (a `4xx`, a local
  check, the post cap) is a clear failure and can be retried at once. Once step
  4 has left, anything short of `success: true` (a timeout, a lost answer, a
  `5xx`) makes the attempt `unknown`, and the next run looks it up first.
- **Text.** The description is the post's `description`, or its `title` when
  there is none, followed by the reconciliation key on a line of its own.
  Facebook's length limit for a Reel description is **(verificar)**; ShortForge
  does not check it.

### The AI-generated label

Every Reel is sent with `is_ai_generated=true`. The only way to turn it off is
`"aiGenerated": false` on the `facebook` post of the plan **you approve**:
`shortforge approve` then says `FACEBOOK WITHOUT THE AI-GENERATED LABEL` before
you type the code. Under `publish: auto` nobody approved the plan, so the label
stays on whatever the plan says.

### The reconciliation key

Each upload carries a line like `sf-3f2a…` (32 hex characters) at the end of its
description, made from the item id, the video's SHA-256 and the network. Before
any upload, and before any retry, `schedule run` lists the Page's reels
(`GET /{page-id}/video_reels`, newest first, up to 1,000) and looks for a
description that holds exactly that word:

- one match: `confirmed`, and nothing is sent;
- more than one: nothing is sent and it waits for you; delete the extra ones,
  and the next run finds the one left;
- a match whose `video_status` is `error`: nothing landed, so it is uploaded
  again at once;
- none: "not there", which counts only after the whole list was read and the
  last attempt is at least 30 minutes old (the settle time).

**Do not remove the `sf-` line** from the description before you publish the
draft. Without it, the lookup cannot find the video.

Whether `GET /{page-id}/video_reels` lists **drafts** is not stated in Meta's
docs **(verificar)**, and the whole lookup depends on it; the tests assume it
does. If it does not, every lookup after an `unknown` attempt says "not there",
a retry 30 minutes later leaves a second draft, and publishing both would make
a duplicate post. **Make the first real upload by hand and watch the Page:**
schedule one Reel, run `shortforge schedule run` yourself, and check in Meta
Business Suite that the draft is there and that a second run says "found on the
network". Only then leave `schedule run` to a timer.

## Video spec

Checked on this computer, from the MP4's own boxes, before any call. A video
that fails waits with the reason and counts as no attempt.

| | Facebook Reels |
|---|---|
| Length | 3 to 90 seconds |
| Frame | 9:16 |
| Container | MP4 |
| Video | H.264 or H.265 |
| Audio | AAC, if there is audio |

Source: the specs section of the
[Reels publishing guide](https://developers.facebook.com/docs/video-api/guides/reels-publishing).

## Limits

- **30 Reels in a rolling 24 hours per Page** through the API, which the app
  must enforce (same guide). ShortForge stops at **25** by default, counted on
  this computer in `quota-facebook.json` next to your connections. Raise it
  with `SHORTFORGE_FACEBOOK_POST_CAP`, up to `30`; a higher value is refused and
  nothing is sent. Whether a draft counts towards Meta's 30 is
  **(verificar)**: ShortForge counts every upload.
- **Business Use Case rate limits.** Every Graph API answer carries an
  `X-Business-Use-Case-Usage` header. When a budget is at 95 % or more, or Meta
  gives an `estimated_time_to_regain_access`, ShortForge stops calling Facebook
  for that long (5 minutes at least), and a throttling error (codes 4, 17, 32,
  613, 80001) pauses it for an hour
  ([rate limiting](https://developers.facebook.com/docs/graph-api/overview/rate-limiting)).
  The pause is kept in `quota-facebook.json` too.
- It only sees its own calls. If another program posts to the same Page, lower
  the cap.

| Variable | Default |
|---|---|
| `SHORTFORGE_FACEBOOK_POST_CAP` | `25` posts in 24 hours (at most `30`) |
| `SHORTFORGE_FACEBOOK_PAGE_ID` | the one Page with `CREATE_CONTENT` |
| `SHORTFORGE_FACEBOOK_REDIRECT_PORT` | a random port |

## Disconnecting

`shortforge disconnect facebook` calls `DELETE /{user-id}/permissions` with the
app token (`app id|app secret`), which removes **all** of this app's
permissions for your user, then deletes the stored connection. That revoking
works with the app token is **(verificar)**; if it fails, use `--force` and
remove the app in your Facebook settings (Business integrations).

## Instagram

Not part of this connector. Instagram Reels through Facebook Login will come in
its own change; Instagram Login (`graph.instagram.com`) is another path Meta
offers, not used here.

## Troubleshooting

| Message | What to do |
|---|---|
| `OAuthException 190` | The token was revoked or the app lost access. `shortforge disconnect facebook --force`, then connect again. |
| `granted more than was asked for` | Your app asks for more on its own (a configuration in the app dashboard). Remove it there and connect again. |
| `manages no Page it can create content on` | Use the account that manages the Page, with a role that has `CREATE_CONTENT`. |
| `can post on N Pages` | Set `SHORTFORGE_FACEBOOK_PAGE_ID`. |
| `facebook post cap reached` | Wait for the time it gives, or raise the cap (at most 30). |
| `Meta asked ShortForge to slow down` | Wait for the time it gives. |
| `… reels on the Facebook Page carry this upload's key` | Delete the extra drafts; the next run confirms the one left. |
| `the lookup could not tell` | Look on the Page. If the video is not there, `shortforge schedule <id> --at <time> --network facebook --confirm-absent`. |

## What was tested

Only against a local mock of Meta's Graph API (`test/facebook.test.mjs`): the
login with PKCE and the long-lived exchange, the exact permissions, a grant
wider than asked and no usable Page (both revoked), an upload as a draft with
the AI label on, the opt-out only under approve, a timeout settled by a lookup
with exactly one reel, a lost answer with nothing created followed by one safe
retry, the settle time, exact and near key matches, a reel Facebook could not
process, the post cap (25, raised to 30, refused above), the usage-header pause,
the video spec, credentials echoed by the server and never logged, a revoked
token, and disconnecting. No test or CI run contacts Meta.
