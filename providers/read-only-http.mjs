// The only network access of the metrics and comments providers. It can only GET,
// only from the hosts listed here, and never follows a redirect, so a credential
// cannot travel anywhere else. Errors never include headers or query strings.
const HOSTS = new Set(['youtubeanalytics.googleapis.com', 'youtube.googleapis.com']);

export async function getJson(url, headers, { fetchImpl = fetch } = {}) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || !HOSTS.has(target.hostname)) throw new Error(`refusing to contact ${target.hostname}`);
  const response = await fetchImpl(target.href, { method: 'GET', headers, redirect: 'error' });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    const reason = String(body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? '').replace(/[^\w ]/g, '');
    throw new Error(`${target.hostname} answered ${response.status}${reason ? ` (${reason})` : ''}`);
  }
  return body;
}

export const VIDEO_ID = /^[\w-]{1,64}$/;
