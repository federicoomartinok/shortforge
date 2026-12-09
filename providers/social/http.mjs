// The only network access of the social connectors. HTTPS to the hosts the
// provider lists (plain HTTP only to 127.0.0.1, for the fake provider), never
// following a redirect. Errors carry the host, the status and a short error
// code, never a body, a header or a query string.
const CODE = /^[a-z0-9_.-]{1,60}$/i;

export function checkUrl(provider, url) {
  const target = new URL(url);
  const loopback = provider.loopbackOnly && target.protocol === 'http:' && target.hostname === '127.0.0.1';
  const official = !provider.loopbackOnly && target.protocol === 'https:' && provider.hosts.includes(target.hostname);
  if (!loopback && !official) throw new Error(`${provider.name}: refusing to contact ${target.host}`);
  return target;
}

export async function call(provider, url, { method = 'GET', form, token, body, headers = {}, timeoutMs = 60_000 } = {}) {
  const target = checkUrl(provider, url);
  let response;
  try {
    response = await fetch(target, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...headers },
      body: form ? new URLSearchParams(form) : body,
    });
  } catch {
    // fetch quotes a bad header value, which may be a credential: drop its message.
    throw new Error(`could not reach ${target.host}`);
  }
  const text = await response.text().catch(() => '');
  let data = null;
  try {
    data = JSON.parse(text);
  } catch { /* an empty answer is fine on success */ }
  if (!response.ok) {
    const reason = typeof data?.error === 'string' && CODE.test(data.error) ? data.error : '';
    throw Object.assign(new Error(`${target.host} answered ${response.status}${reason ? ` (${reason})` : ''}`), { status: response.status });
  }
  return data ?? {};
}
