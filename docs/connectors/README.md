# Connectors

[Back to the README](../../README.md)

A **connector** lets ShortForge act on your account on a social network.

> **No real network yet.** This version has the shared base and one network that
> does not exist, `fake`, used by the tests. Each real network arrives with its
> own page here.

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
and a silent draft or a discarded item is never sent. An agent writes that report,
so it is a quality step, not a protection against a careless or hostile agent.
Only you should edit this file.

Replying is not built yet: `reply` is read by no command so far.

## Scheduling

`schedule` writes a request in `work/<id>/schedule.json`. Nothing runs in the
background: run `shortforge schedule run` yourself, or from your system's timer
(cron, Task Scheduler). Every condition is checked at that moment:

- the connection has the `publish` permission;
- the item is not blocked or discarded, and `shortforge check` passes for it;
- you approved that video for that network, or the policy is `auto` and blind QA
  passed it;
- the same video was not already sent there.

Videos are sent as **private**. Making one public is your step on the network.

An entry that cannot be sent yet stays `pending` and says why. A `failed` one is
not retried by itself: schedule it again. If an attempt got no answer (a timeout,
a server error, a run that stopped halfway), the video may be on the network:
`schedule` then asks you, in your terminal, to confirm that it is not.

## Action log

Every action is added to `memory/actions.log`, and to `work/<id>/actions.log` when
it is about a video. One JSON line each: time, who (`cli`, `scheduler`,
`policy:auto` or the name on the approval), action, network, result and link.
Credentials are masked. ShortForge only adds lines.

## Security model

**Where tokens are.** In the system keychain (Windows Credential Manager, macOS
Keychain, or the Linux Secret Service): the refresh token, your client ID and
secret, the account name and the permissions. They are per computer user, so all
your projects share them. Access tokens are never saved.

**Without a keychain** (for example a Linux server with no desktop), they go to an
encrypted file in `~/.shortforge/`, or `SHORTFORGE_HOME`, never inside the
project, with a warning. Set `SHORTFORGE_PASSPHRASE` to encrypt it with your own
phrase. Without one, the key is kept next to the file, which protects little more
than against reading it by accident. `SHORTFORGE_KEYCHAIN=off` forces this file.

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
running `shortforge connect`, `disconnect` or `schedule run`. You do those
yourself. See [what the guard protects](../support.md#what-the-guard-protects).
