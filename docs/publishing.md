# Publishing

[Back to the README](../README.md)

Before you approve, the agent prepares `work/<id>/publish-plan.json` and shows you the posts and networks. Ask for the packet after approval.

ShortForge prepares everything: the video, the texts, the AI label, the date
and the approval. Then the agent helps you publish **from each network's own
website, in your own browser**, where you are already signed in: YouTube Studio,
TikTok Studio, Meta Business Suite (Facebook) and Instagram on the web. It uses
the browser tool your IDE has: [Claude in Chrome](https://claude.com/chrome) is
the example; Playwright MCP, Cursor's browser or Antigravity's browser are
alternatives. With none, it guides you step by step.

```sh
shortforge publish-plan <id> --assist tiktok   # what to copy; read-only
```

It refuses without your approval of that exact video. The agent never types
your passwords or codes, never solves a CAPTCHA or accepts terms, and asks you
before pressing "Schedule" or "Publish". See the
[`publish-assist` skill](../.agents/skills/publish-assist/SKILL.md).

This is the recommended way. Optional: for YouTube only, an
[API connector](connectors/README.md) can upload private videos from your
own Google project. It has never been tried against the real API.
