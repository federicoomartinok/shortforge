# Connectors

[Back to the README](../../README.md)

A **connector** lets ShortForge act on your account on a social network.

**YouTube is the only API connector. It is optional and has never been tried
against the real API.** For YouTube, TikTok, Facebook and Instagram, the recommended way to publish is from each network's
own website, with the agent helping in your browser: see the
[`publish-assist` skill](../../.agents/skills/publish-assist/SKILL.md) and
`shortforge publish-plan <id> --assist <network>`. No other API connectors are
planned.

| Network | Page | Can |
|---|---|---|
| YouTube | [youtube.md](youtube.md) | publish (private), reply |
| `fake` | | a network that does not exist, for the tests |

## Concepts

- **Your own app.** Each network asks you to register an "app" and gives it a
  **client ID** (sometimes also a **client secret**). ShortForge ships none: you
  create yours.
- **Login in your browser.** `connect` opens the network's official page. You type
  your password there, never into ShortForge. The network sends the answer back to
  your own computer (`http://127.0.0.1`, a random port). The method is OAuth 2.0
  with PKCE.
- **Permissions.** You choose them when you connect: `read`, `publish`, `reply`.
  Only what you chose is requested. If a network grants more than was asked,
  ShortForge revokes the token and does not connect.
- **Policy.** `channel/policy.yaml` says what needs your approval.

## Commands

```sh
shortforge connect <network> --allow read,publish   # log in
shortforge connections                              # accounts and permissions
shortforge disconnect <network>                     # revoke and delete
shortforge schedule <id> --at 2027-01-31T18:00:00-03:00 --network <network>
shortforge schedule run                             # send what is due
shortforge reply <id> --network <network>           # send reply drafts
```

`connect` asks for your client ID, or reads `SHORTFORGE_<NETWORK>_CLIENT_ID` (and
`_CLIENT_SECRET`, only for networks that need it). They are not command line
options, so they do not end up in your shell history. Do not write them in the
project.

To change permissions, disconnect and connect again.

## Policy

```yaml
# channel/policy.yaml
networks:
  youtube:
    publish: approve   # the default
    reply: approve     # the default
```

| Value | Meaning |
|---|---|
| `approve` | You decide each time. Publishing needs your [approval](../how-it-works.md#approving-a-video) of that exact video, for that network. |
| `auto` | ShortForge may do it without asking you. Set it per network and per action. |

Anything not listed is `approve`. A misspelled key or value is an error, and then
nothing is sent.

**Think before using `auto`.** With `publish: auto`, whoever can run
`shortforge schedule run` in your project can send a video nobody watched. The
hooks stop an AI agent from running it, but they are not a security boundary. `auto` skips only your approval: `shortforge check` must still
pass, `work/<id>/qa-report.json` must be a passing blind QA of that exact video,
and a silent draft, a demonstration with tones in place of a voice or a discarded item is never sent. An agent writes that report,
so it is a quality step, not a protection against a careless or hostile agent.
Only you should edit this file.

`reply` is read by `shortforge reply`. Under `approve` it asks you, in your
terminal, before each reply; under `auto` it sends every draft.

## Scheduling

`schedule` writes a request in `work/<id>/schedule.json`. Nothing runs in the
background: run `shortforge schedule run` yourself, or from your system's timer
(cron, Task Scheduler). Every condition is checked at that moment:

- the connection has the `publish` permission;
- the item is not blocked or discarded, and `shortforge check` passes for it;
- you approved that video for that network, or the policy is `auto` and blind QA
  passed it;
- the same video was not already sent there.

Videos are sent as **private**. Making one public is your step on the network,
with one exception: a YouTube post that you approved with
`"visibility": "public"` and a future `scheduledAt` is made public by YouTube at
that time, with no further step ([YouTube](youtube.md#publishing)).

An entry that cannot be sent yet stays `pending` and says why. A `failed` one is
not retried by itself: schedule it again.

## States and retries

Every action on a network moves through these states: sending a video and
sending a reply.

| State | Meaning |
|---|---|
| `planned` | About to be sent. |
| `submitted` | Being sent, no answer yet. |
| `confirmed` | The network has it. Only this counts as published. |
| `unknown` | No clear answer: a timeout, a lost or server-error answer, a run that stopped halfway. It may be on the network. |
| `failed` | It did not arrive: the network refused it, or a lookup proved it is not there. |

**Before any upload**, `schedule run` looks the video up on the network by its
key, built from the item, the video and the network (the connector uses it as the
idempotency key, or writes it where it can be searched). So an upload is not
repeated just because the local records were lost. Found means `confirmed`, and
nothing is sent. If the network cannot answer, nothing is sent. A network that
cannot be searched never sends on its own, not even the first time: each upload
waits until you look there and confirm it is absent (below). Keep that in mind
when connecting a real network.

An `unknown` action is settled by that lookup, on a later run:

- found: it is marked `confirmed` and not sent again;
- proven absent: it is sent again, if every condition above still holds, your
  approval of that exact video included;
- cannot tell, or too soon after sending: it stays `unknown`.

"Too soon" is the network's settle time. It is skipped only when the attempt
was clearly refused before anything left (the log line says `refused`), or the
network confirmed it failed: then nothing landed, and it is sent again at once.

It also stays `unknown`, whatever the lookup says, for records written before
actions had a key, and when a schedule entry says something was sent and no log
explains it.

A video is sent at most 3 times to a network. When a lookup cannot tell, when the
network cannot be searched, or after the third time, look there yourself and run
`shortforge schedule <id> --at <time> --network <network> --confirm-absent`. It
asks you to type an answer in your terminal.

`work/<id>/publication.json` says what happened. ShortForge writes `uploaded` only
for a `confirmed` upload. After you make a video public on the network you may
change it to `published` yourself. `shortforge check` rejects a video reported as
on the network when the log does not confirm it. Under `approve` a publication
needs `approval.json`; only under `auto` does the log of an automatic upload
replace it, so switching back to `approve` makes `check` ask for an approval of
the videos sent that way.

**What can still go wrong.** A video can be uploaded twice if every local record
of it is lost (both logs, `publication.json` and the schedule entry) and the
network does not list the first upload yet; if the item is also renamed and the
records lost, the lookup uses another key; and two computers running at the
same moment on copies of the project do not see each other. On one computer, a
run takes two locks: `connections.lock` in `SHORTFORGE_HOME` (the tokens are per
user) and `memory/actions.lock` next to the logs (the logs are per project), so
two runs on one project see each other even with different `SHORTFORGE_HOME`
folders. If a run was killed, delete the lock file it names.

## Action log

Every action is added to `memory/actions.log`, and to `work/<id>/actions.log` when
it is about a video. One JSON line each: time, who (`cli`, `scheduler`,
`policy:auto` or the name on the approval), action, network, state or result and
link. Each change of state is its own line.
Credentials are masked. ShortForge only adds lines.

## Security model

**Where tokens are.** In the system keychain (Windows Credential Manager, macOS
Keychain, or the Linux Secret Service): the refresh token, your client ID and
secret, the account name and the permissions. They are per computer user, so all
your projects share them. Access tokens are never saved.

**Without a keychain**, set `SHORTFORGE_PASSPHRASE` to encrypt connections
in `~/.shortforge/` or `SHORTFORGE_HOME`, outside the project. The less secure
option, `SHORTFORGE_ALLOW_PLAIN_FILE=1`, stores the key beside the encrypted
file. Anyone who can read both files can read the tokens.

Without either setting, saving a connection to disk fails, even with
`SHORTFORGE_KEYCHAIN=off`. Existing connections with an adjacent key can
still be read and disconnected with a warning. To switch to a passphrase,
disconnect those accounts before setting it, then reconnect.

**What is protected.** Tokens are not printed or logged, and each connector only
contacts its network's own addresses over HTTPS (`fake`: only your computer).

**What is not.** A program running as your own user, an AI agent included, can
read your keychain entries, edit the policy, schedule file or logs, or make an
approval with a key of its own. Instructions and
[safety scripts](../support.md) make that harder in some tools; they are not a
security boundary. If you cannot trust what runs on the computer, do not connect
an account to it.

## What only you do

- Create the accounts and the developer apps.
- Accept each network's terms, and pass its reviews or audits.
- Log in, in your browser.
- Edit `channel/policy.yaml` and run `shortforge approve`.
- If an app or token leaks, revoke it on the network's site.

## What an agent cannot do

With the hooks on, an AI agent is stopped from changing `channel/policy.yaml` or
the action logs, from reading or touching the stored connection files, and from
running `shortforge connect`, `disconnect`, `schedule run` or `reply`. You do those
yourself. See [what the guard protects](../support.md#what-the-guard-protects).
