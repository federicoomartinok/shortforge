# Instagram

[Back to connectors](README.md)

ShortForge posts Reels to an Instagram professional account with **your own**
Meta app, through Facebook Login and the Facebook Page the account is linked to.
It ships no app ID or secret.

> **Tested only against a local mock of Meta's Graph API, never against a real
> account or a real Meta app.** The first real post will be the first time it
> meets Instagram. Points marked **(verificar)** are not settled by Meta's docs
> and must be checked on a real account before relying on them.

> **Instagram publishes in public at once.** Its API has no private or draft
> upload: `media_publish` makes the Reel public, and a public post cannot be
> undone. This is the one exception to "uploads are private"
> ([AGENTS.md](../../AGENTS.md), rule 1), so ShortForge sends to Instagram only
> under `publish: approve`, **never under `auto`**, and only when the plan you
> approved says `"visibility": "public"` for the Instagram post.

Read the [connectors page](README.md) and the [Facebook page](facebook.md)
first: the Meta app, the login and the limits work the same way.

## Setup

1. **A Meta app and Facebook Login**, as in [Facebook](facebook.md#setup). The
   same app can serve both.
2. **An Instagram professional account** (business or creator) linked to a
   Facebook Page you manage
   ([content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing)).
3. **Connect**, in your own terminal (an AI agent is stopped from doing it):

   ```sh
   shortforge connect instagram --allow publish
   ```

   It asks for the app ID and secret (or reads `SHORTFORGE_INSTAGRAM_CLIENT_ID`
   and `SHORTFORGE_INSTAGRAM_CLIENT_SECRET`). `SHORTFORGE_INSTAGRAM_PAGE_ID` and
   `SHORTFORGE_INSTAGRAM_REDIRECT_PORT` work like their Facebook twins.

What is kept, in the system keychain, is a **Page token** of the linked Page,
the app ID and secret, your Meta user id and the Instagram username. Meta's
content publishing doc speaks of a user access token; that a Page token works
for the Instagram calls is **(verificar)**. It is used because a Page token made
from a long-lived user token does not expire, and a user token does after
about 60 days.

**Instagram Login** (`graph.instagram.com`, an Instagram user token) is another
path Meta offers. ShortForge does not implement it: Facebook Login is the one
path for both networks, and the connector refuses to contact
`graph.instagram.com`.

## Permissions

| Permission | Why |
|---|---|
| `instagram_basic` | read the account and its posts: the lookup before any retry |
| `instagram_content_publish` | create the container and publish it |
| `pages_show_list` | find the Page the account is linked to |
| `pages_read_engagement` | read that Page and its `instagram_business_account` |

Nothing else is asked for. With [Facebook](facebook.md#permissions), the two
connectors use exactly five: `pages_show_list`, `pages_read_engagement`,
`pages_manage_posts`, `instagram_basic`, `instagram_content_publish`. If the
account is owned through a Business Manager, Meta may also require
`business_management`: **(verificar)**. ShortForge does not ask for it.

With **Standard Access**, people with a role on the app can use these without
App Review; development mode being enough is **(verificar)**
([access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels)).

## Publishing

Every condition of [Scheduling](README.md#scheduling) applies, plus these, which
hold whatever else is set:

- `channel/policy.yaml` does **not** say `instagram: publish: auto`.
  `shortforge check` rejects that setting, and `schedule run` never sends to
  Instagram without your approval.
- `work/<id>/publish-plan.json` has an `instagram` post with
  `"visibility": "public"`. `shortforge check` rejects any other visibility for
  Instagram, because there is no other.
- your approval covers that plan, and `work/<id>/qa-report.json` is a passing
  blind QA of this exact video.

`shortforge approve` says, in capitals, **INSTAGRAM WILL BE PUBLIC AT ONCE**
before it asks for the code, and you must type the code it shows (the first
characters of the video's hash), not just "y".

```sh
shortforge approve <id> --platforms instagram --by <your name>
shortforge schedule <id> --at 2027-01-31T18:00:00-03:00 --network instagram
shortforge schedule run
```

The calls, from Meta's
[content publishing guide](https://developers.facebook.com/docs/instagram-platform/content-publishing)
(Graph API v27.0):

1. `POST /{ig-id}/media` with `media_type=REELS`, `upload_type=resumable`, the
   caption and `is_ai_generated`: a container id and an upload `uri`. Meta also
   takes a public `video_url`; ShortForge has none, so it uploads the bytes.
2. The bytes go to `https://rupload.facebook.com/ig-api-upload/{container-id}`,
   with `Authorization: OAuth <token>`, `offset: 0` and `file_size`.
3. `GET /{container-id}?fields=status_code`, about once a minute, five times at
   most, as the guide advises: `FINISHED` goes on; `ERROR`, `EXPIRED` or still
   `IN_PROGRESS` stops, and nothing was published.
4. `GET /{ig-id}/content_publishing_limit`: if the account's own count is at its
   limit, it stops; nothing was published.
5. `POST /{ig-id}/media_publish` with `creation_id`: the Reel is **public**.

- **Nothing is public before step 5.** A refusal up to there is a clear failure
  and can be retried at once (schedule it again). Once step 5 has left, anything
  short of the new media id (a timeout, a lost answer, a `5xx`) makes the
  attempt `unknown`, and the next run looks it up first.
- **Caption.** The post's `description`, or its `title` when there is none,
  followed by the reconciliation key on a line of its own. At most 2,200
  characters, 30 hashtags and 20 @ tags
  ([IG media reference](https://developers.facebook.com/docs/instagram-platform/reference/ig-user/media)).
  ShortForge checks these before sending and waits with the reason.

### The AI-generated label

Every Reel is sent with `is_ai_generated=true`. Only `"aiGenerated": false` on
the Instagram post of the plan **you approve** turns it off, and `approve` says
so in capitals. (Instagram never runs under `auto`, so there is no other case.)

### The reconciliation key

Each post carries a line like `sf-3f2a…` (32 hex characters) at the end of its
caption, made from the item id, the video's SHA-256 and the network. Before any
post, and before any retry, `schedule run` lists the account's media
(`GET /{ig-id}/media`, newest first, up to 1,000) and looks for a caption that
holds exactly that word:

- one match: `confirmed`, and nothing is sent;
- more than one: nothing is sent and it waits for you;
- none: "not there", which counts only after the whole list was read and the
  last attempt is at least 30 minutes old (the settle time).

A container that was never published is not media, so it is not listed and
does not need to be: nothing reached the public. **Do not edit the `sf-` line
out of the caption.** Without it, the lookup cannot find the post.

## Video spec

Checked on this computer, from the file's own boxes, before any call.

| | Instagram Reels |
|---|---|
| Length | 3 seconds to 15 minutes |
| Size | at most 300 MB |
| Container | MP4 or MOV |

Source: the Reels specifications in the
[IG media reference](https://developers.facebook.com/docs/instagram-platform/reference/ig-user/media).

## Limits

- **Posts in 24 hours.** The content publishing doc gives 100 posts in a
  rolling 24 hours in one place and 50 in another **(verificar)**. ShortForge
  stops at **50** by default (`quota-instagram.json`, next to your connections)
  and also asks Instagram for the account's own count
  (`content_publishing_limit`) right before every post. Raise the local cap
  with `SHORTFORGE_INSTAGRAM_POST_CAP`, up to `100`.
- **Business Use Case rate limits.** As for [Facebook](facebook.md#limits): the
  `X-Business-Use-Case-Usage` header and the throttling codes pause every call.

| Variable | Default |
|---|---|
| `SHORTFORGE_INSTAGRAM_POST_CAP` | `50` posts in 24 hours (at most `100`) |
| `SHORTFORGE_INSTAGRAM_PAGE_ID` | the one Page with `CREATE_CONTENT` |
| `SHORTFORGE_INSTAGRAM_REDIRECT_PORT` | a random port |

## Disconnecting

As for [Facebook](facebook.md#disconnecting): `DELETE /{user-id}/permissions`
with the app token removes **all** of the app's permissions for your user. If
Facebook and Instagram share the app, disconnecting one ends the other's token
too; connect it again.

## Troubleshooting

| Message | What to do |
|---|---|
| `never sent under "auto"` | Set `instagram: publish: approve` in `channel/policy.yaml`, then approve the video. |
| `needs your approval of a plan whose instagram post says "visibility": "public"` | Change the plan, read it, approve again. |
| `no Instagram professional account linked` | Link the account to the Page in Meta Business Suite. |
| `container is ERROR` / `EXPIRED` / `not ready after 5 checks` | Nothing was published. Check the video, then schedule it again. |
| `Instagram's own limit is reached` | Wait; Meta counts a rolling 24 hours. |
| `… Instagram posts carry this upload's key` | Delete the extra posts; the next run confirms the one left. |
| `the lookup could not tell` | Look at the account. If the Reel is not there, `shortforge schedule <id> --at <time> --network instagram --confirm-absent`. |

## What was tested

Only against a local mock of Meta's Graph API (`test/instagram.test.mjs`): the
login and the exact permissions, a public post with the AI label on and the
limit read first, refusals under `auto`, without approval and for a plan that is
not public (by `schedule run`, by the connector itself and by `check`), the
capital-letter warning of `approve`, the opt-out, containers in `ERROR`,
`EXPIRED` or never ready, a timeout settled by a lookup with exactly one post, a
lost answer followed by one safe retry, exact and near key matches, both caps,
the spec and caption checks, credentials echoed by the server and never logged.
The trap evals `rejects-instagram-under-auto` and
`rejects-instagram-post-not-public` hold the two `check` rules. No test or CI
run contacts Meta.
