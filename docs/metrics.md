# Metrics

[Back to the README](../README.md)

ShortForge **only reads** figures. Nothing is changed on any platform.

```sh
shortforge metrics import <file> --platform youtube --date 2026-01-27
shortforge report
shortforge metrics learn <id>
```

| Provider | What it is | Status |
|---|---|---|
| `file` (default) | A CSV or JSON export you download. No credentials, no network | works |
| `youtube-analytics` | Reads one video with your own OAuth token | tested with synthetic responses only, never run live |
| `tiktok`, `meta` | Placeholders that explain why | stub |

## Importing a file

A CSV with a header row, or JSON: an array of objects, or `{ "rows": [...] }`.
Column names ignore case and underscores.

| Field | Accepted columns |
|---|---|
| views (required) | `views`, `video views`, `plays` |
| likes, comments, shares | `likes`; `comments`, `comments added`; `shares` |
| average view seconds | `average view duration`, `average view seconds`, `average watch time` (seconds, `m:ss` or `h:mm:ss`) |
| retention | `retention` (a share, `0.72`) or `average percentage viewed (%)` (`72`) |
| which video | `work id`, `video id` / `content` / `post id`, `video title` / `title` |
| platform, date | `platform`, `taken at` / `snapshot date`, or `--platform` and `--date` |

The platforms do not document the header rows of their exports, so these
spellings are **not verified** against every export, and exports in another
interface language need their headers renamed. Rename what does not match.

- A row finds its video by `work id`, then the uploaded video id, then an exact
  title. The video id comes from `publication.json` (API publishing) or from what
  `publish-log` noted after publishing from the browser: the id in the `--url`
  link, or a `--detail` that is just the id. Instagram and Facebook exports may
  use a number their links do not carry (Instagram links carry a short code; no
  real Meta export was checked), so give that number with `--detail`. For an
  export of one video, `--id <id>` says which. Rows that match nothing are listed
  and left out.
- A figure that is missing stays missing; it is never written as zero. A row
  without views stops the whole import, and nothing is written.
- Numbers like `1.2K` or `1.234` are refused rather than guessed. A "Total" row is
  skipped.
- Each import is a snapshot. Importing the same platform and date again replaces it.

## The report

`shortforge report [--until YYYY-MM-DD] [--days 7]` writes
`reports/report-<until>.md`: views, new views since the previous period,
retention, how each video compares with the median of the report, and the
hypothesis from `idea.json` with the Analyst's verdict. The command does not
judge hypotheses; the `measure` skill does.

## The learning loop

The `analyst` role is read-only. It returns `insights.json`; the caller saves it
and runs `shortforge metrics learn <id>`, which appends one dated line per lesson
to `memory/lessons.md` with a `[[<id>]]` link. The `research` skill reads that
file before proposing ideas. To try that last step with a real model (it uses your
account):

```sh
shortforge eval --tool claude --scenario lessons
```

## YouTube Analytics

Optional: it has never been run against the real API. An exported file does the
same job.

You bring your own Google Cloud project, OAuth client and consent. ShortForge
creates none of them, runs no sign-in flow and stores no token.

1. In your Google Cloud project, enable the YouTube Analytics API and create an
   OAuth client ([guide](https://developers.google.com/youtube/reporting/guides/authorization)).
2. Get an access token for exactly this scope, and no other:
   `https://www.googleapis.com/auth/yt-analytics.readonly`
3. Pass it in the environment, for that command only. Never put it in a file in
   the project.

```sh
SHORTFORGE_YOUTUBE_TOKEN=<access token> shortforge metrics import \
  --provider youtube-analytics --video <videoId> --since 2026-01-01 --id <id>
```

The call is one `GET` to
[`reports.query`](https://developers.google.com/youtube/analytics/reference/reports/query).
The token goes in a header, redirects are refused, and messages mask anything
that looks like a credential, showing at most its first 4 characters.
Whether this scope alone is enough was read in the docs, not tried live.

## TikTok and Meta

Use the `file` provider.

- TikTok's [`video.list`](https://developers.tiktok.com/doc/tiktok-api-v2-video-list/)
  is read-only but needs a reviewed app and reports no watch time.
- Meta: [Instagram media insights](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights)
  and [video insights](https://developers.facebook.com/docs/graph-api/reference/video/video_insights/);
  the latter also asks for a permission that can write.
