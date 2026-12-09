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

// OAuth errors are a string; Google API errors are { error: { errors: [{ reason }] } }.
function reasonOf(data) {
  const reason = typeof data?.error === 'string' ? data.error : data?.error?.errors?.[0]?.reason ?? data?.error?.status;
  return typeof reason === 'string' && CODE.test(reason) ? reason : '';
}

/**
 * One request, whatever the status. A 3xx is returned, never followed (an
 * upload session answers 308 to say how much it has). Throws only when there
 * is no answer.
 */
export async function exchange(provider, url, { method = 'GET', form, token, body, headers = {}, timeoutMs = 60_000 } = {}) {
  const target = checkUrl(provider, url);
  let response;
  try {
    response = await fetch(target, {
      method,
      redirect: 'manual',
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
  return { status: response.status, headers: response.headers, data, host: target.host };
}

export const failure = ({ status, data, host }) => {
  const reason = reasonOf(data);
  return Object.assign(new Error(`${host} answered ${status}${reason ? ` (${reason})` : ''}`), { status, reason });
};

export async function call(provider, url, options = {}) {
  const answer = await exchange(provider, url, options);
  if (answer.status < 200 || answer.status > 299) throw failure(answer);
  return answer.data ?? {};
}
