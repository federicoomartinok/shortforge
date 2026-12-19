// Metrics providers only read. Interface: { name, fetch(options) -> records },
// where a record is { platform, takenAt, views, workId?, videoId?, title?, ... }.
import { guarded, redact } from '../redact.mjs';
import file from './file.mjs';
import { meta, tiktok } from './stubs.mjs';
import youtube from './youtube-analytics.mjs';

const PROVIDERS = [file, youtube, tiktok, meta].map(guarded);

export function metricsProvider(name = 'file') {
  const found = PROVIDERS.find((p) => p.name === name);
  if (!found) throw new Error(`unknown metrics provider "${redact(name)}" (known: ${PROVIDERS.map((p) => p.name).join(', ')})`);
  return found;
}
