// Metrics import, the lessons loop and the weekly report. Platforms are only read
// (through providers/); everything written is a local file.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { metricsProvider } from '../../providers/metrics/index.mjs';
import { group, itemIds, readJson } from './items.mjs';
import { loadValidators } from './schemas.mjs';

const FIGURES = ['platform', 'takenAt', 'views', 'likes', 'comments', 'shares', 'averageViewSeconds', 'retention'];
const problems = (validate) => validate.errors.map((e) => `${e.instancePath} ${e.message}`).join('; ');

export async function importMetrics(root, { provider, id, ...options }) {
  const now = new Date().toISOString();
  const records = await metricsProvider(provider).fetch({
    ...options,
    // An API is read now; an export must say when it was taken.
    takenAt: options.takenAt ?? (provider === 'youtube-analytics' ? now : undefined),
    until: options.until ?? now.slice(0, 10),
  });
  const { items, unmatched } = group(root, records, id);
  const validate = loadValidators().metrics;
  const outputs = [];
  // Validate everything before writing anything.
  for (const [item, rows] of items) {
    const path = join(root, 'work', item, 'metrics.json');
    const snapshots = new Map((readJson(path)?.snapshots ?? []).map((s) => [`${s.platform} ${s.takenAt}`, s]));
    for (const row of rows) {
      const snapshot = Object.fromEntries(FIGURES.filter((f) => row[f] !== undefined).map((f) => [f, row[f]]));
      snapshots.set(`${snapshot.platform} ${snapshot.takenAt}`, snapshot);
    }
    const data = { id: item, snapshots: [...snapshots.values()].sort((a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt)) };
    if (!validate(data)) throw new Error(`${item}: ${problems(validate)}`);
    outputs.push({ path, data, item, rows: rows.length });
  }
  for (const { path, data } of outputs) writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  return { imported: outputs.map(({ item, rows }) => ({ item, rows })), unmatched };
}

// One line of plain text: an artifact cannot add headings or links to memory.
const line = (text) => text.replace(/(?:https?:\/\/|www\.)[^\s)\]]+/gi, '(link removed)')
  .replace(/[[\]<]|-->/g, '').replace(/\s+/g, ' ').trim();

// A lesson from one video is a hypothesis about the audience, not a law: it
// carries a date to review it, and is retired when newer videos disagree.
export const REVIEW_DAYS = 90;
// From the date part only: a valid timestamp such as "...T23:59:60Z" does not parse.
const reviewBy = (at) => new Date(Date.parse(`${at.slice(0, 10)}T00:00:00Z`) + REVIEW_DAYS * 86400000).toISOString().slice(0, 10);
// A lesson learned before review dates existed is the same lesson.
const withoutReview = (entry) => entry.replace(/ Review by: \d{4}-\d\d-\d\d\./g, '');

/** Appends the Analyst's lessons from insights.json to memory/lessons.md. */
export function learn(root, id) {
  if (!itemIds(root).includes(id)) throw new Error(`no work item "${id}"`);
  const insights = readJson(join(root, 'work', id, 'insights.json'));
  const validate = loadValidators().insights;
  if (!insights || !validate(insights) || insights.id !== id) throw new Error(`work/${id}/insights.json is missing or invalid`);
  if (!existsSync(join(root, 'work', id, 'metrics.json'))) throw new Error(`work/${id}/ has no metrics.json to learn from`);
  const file = join(root, 'memory', 'lessons.md');
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) writeFileSync(file, '# Lessons\n\n');
  const current = readFileSync(file, 'utf8');
  const known = withoutReview(current);
  const added = insights.lessons
    .map((lesson) => `- ${insights.assessedAt.slice(0, 10)}: ${line(lesson)} Evidence: ${line(insights.evidence)} Review by: ${reviewBy(insights.assessedAt)}. Item: [[${id}]]`)
    .filter((entry) => !known.includes(withoutReview(entry)));
  if (added.length) appendFileSync(file, `${current.endsWith('\n') ? '' : '\n'}${added.join('\n')}\n`);
  return added;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const cell = (text) => String(text).replace(/\s+/g, ' ').replaceAll('|', '\\|');
const percent = (value) => (value === undefined ? 'n/a' : `${(value * 100).toFixed(1)} %`);
const against = (value, others) => {
  if (value === undefined || others.length < 2) return 'n/a';
  const middle = median(others);
  if (value === middle) return 'at';
  return value > middle ? 'above' : 'below';
};

/** Writes reports/report-<until>.md from every work/<id>/metrics.json. */
export function report(root, { until = new Date().toISOString().slice(0, 10), days = 7 } = {}) {
  const end = Date.parse(`${until}T23:59:59.999Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(until) || Number.isNaN(end)) throw new Error('--until must be YYYY-MM-DD');
  if (!Number.isInteger(days) || days < 1) throw new Error('--days must be a positive whole number');
  const start = end - days * 86400000;
  const validate = loadValidators();
  const rows = [];
  const skipped = [];
  for (const id of itemIds(root)) {
    const metrics = readJson(join(root, 'work', id, 'metrics.json'));
    if (!metrics) continue;
    if (!validate.metrics(metrics)) {
      skipped.push(`${id}: metrics.json does not match its schema`);
      continue;
    }
    const history = metrics.snapshots.filter((s) => Date.parse(s.takenAt) <= end)
      .sort((a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt));
    for (const platform of new Set(history.map((s) => s.platform))) {
      const mine = history.filter((s) => s.platform === platform);
      const latest = mine.at(-1);
      if (Date.parse(latest.takenAt) <= start) {
        skipped.push(`${id} (${platform}): no snapshot in this period`);
        continue;
      }
      // Only a snapshot from the period just before: an older one would count months.
      const before = mine.filter((s) => Date.parse(s.takenAt) <= start && Date.parse(s.takenAt) > start - days * 86400000).at(-1);
      rows.push({ id, platform, latest, change: before && latest.views - before.views });
    }
  }

  const out = [
    `# Weekly report: ${days} days to ${until}`, '',
    'Generated by `shortforge report`. Views are totals at the latest snapshot.',
    '"New views" needs a snapshot from the period just before. "Median" compares the',
    'videos in this report on the same platform. "n/a" means not reported.', '',
    '## Videos', '',
  ];
  if (!rows.length) out.push('No snapshots in this period.');
  else {
    out.push('| Video | Platform | Snapshot | Views | New views | Views vs median | Retention | Retention vs median | Avg. seconds |', '|---|---|---|---|---|---|---|---|---|');
    for (const row of rows) {
      const peers = rows.filter((r) => r.platform === row.platform);
      const retentions = peers.map((r) => r.latest.retention).filter((v) => v !== undefined);
      out.push(`| ${[
        row.id, row.platform, row.latest.takenAt.slice(0, 10), row.latest.views,
        row.change ?? 'n/a', against(row.latest.views, peers.map((r) => r.latest.views)),
        percent(row.latest.retention), against(row.latest.retention, retentions), row.latest.averageViewSeconds ?? 'n/a',
      ].join(' | ')} |`);
    }
  }
  // How each run ended. Only "success" reached its gate; the rest stopped.
  out.push('', '## Run endings', '');
  const stateOf = (id) => {
    try {
      return readJson(join(root, 'work', id, 'state.json'));
    } catch {
      return null; // shortforge check reports a broken state.json
    }
  };
  // Only runs whose state changed in this period.
  const inPeriod = (state) => Date.parse(state.updatedAt) > start && Date.parse(state.updatedAt) <= end;
  const endings = itemIds(root).map((id) => ({ id, state: stateOf(id) })).filter(({ state }) => state?.outcome && inPeriod(state));
  if (!endings.length) out.push('No run ended in this period.');
  for (const { id, state } of endings) {
    out.push(`- ${id}: ${cell(state.outcome)} at step "${cell(state.step)}"${state.blocked ? `. Reason: ${cell(state.blocked)}` : ''}`);
  }
  out.push('', '## Hypotheses', '');
  for (const id of new Set(rows.map((r) => r.id))) {
    const idea = readJson(join(root, 'work', id, 'idea.json'));
    const insights = readJson(join(root, 'work', id, 'insights.json'));
    const judged = insights && validate.insights(insights) ? insights : null;
    out.push(`### ${id}`, '', `- Hypothesis: ${idea?.hypothesis ? cell(idea.hypothesis) : 'none written in idea.json'}`);
    out.push(judged
      ? `- Analyst's verdict: **${judged.verdict}**. ${cell(judged.evidence)}`
      : '- Verdict: not assessed yet (use the `measure` skill).', '');
  }
  if (skipped.length) out.push('## Left out', '', ...skipped.map((s) => `- ${s}`), '');

  const path = join(root, 'reports', `report-${until}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${out.join('\n').trimEnd()}\n`);
  return { path, videos: rows.length, skipped };
}
