/**
 * EmDash REST API access for the site's scripts
 * (https://docs.emdashcms.com/reference/rest-api/).
 *
 * - Local (`astro dev`): EmDash's development bypass finishes setup and signs
 *   in `dev@emdash.local` as Admin
 *   (https://docs.emdashcms.com/guides/authentication/).
 * - A deployed site: an API token from Settings > API Tokens in
 *   `EMDASH_TOKEN`, as the EmDash CLI reads it, and any extra headers the
 *   site needs in `EMDASH_HEADERS` ("Name: Value", one per line), as the CLI
 *   reads them (https://docs.emdashcms.com/deployment/schema-evolution/#change-the-schema-from-the-cli).
 * - A deployed site that signs people in with Cloudflare Access: no API token,
 *   only the Access token that `cloudflared access login` gets, in
 *   `EMDASH_HEADERS` as `cf-access-token: ...`
 *   (https://developers.cloudflare.com/cloudflare-one/tutorials/cli/). EmDash
 *   reads the person from it, so the script can do what their role allows.
 * - A deployed site reached through something that already authenticates
 *   the requests (a proxy that adds the credentials): neither. In this case
 *   and the one before, `/_emdash/api/auth/me` must answer with a signed-in
 *   user. Node's own fetch uses HTTPS_PROXY only with NODE_USE_ENV_PROXY=1.
 */

/**
 * Returns the session cookies as `name=value` pairs, finishing setup first on
 * a database that is not set up. Local only.
 *
 * Setup is run only when needed: EmDash's setup bypass applies
 * seed/seed.json to the database every time it runs (skipping what exists),
 * which on a database with older content would add the seed's schema
 * beside it (scripts/migrate/ expects the older schema as it is).
 */
export async function signIn(base) {
  const bypass = () => fetch(`${base}/_emdash/api/auth/dev-bypass?redirect=/`, { redirect: 'manual' });
  const cookiesOf = (response) => response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);
  const status = await fetch(`${base}/_emdash/api/setup/status`).then((r) => r.json()).catch(() => null);
  if (status?.data?.needsSetup !== false) {
    await fetch(`${base}/_emdash/api/setup/dev-bypass`, { method: 'POST', headers: { 'X-EmDash-Request': '1' } });
  }
  const response = await bypass();
  const cookies = cookiesOf(response);
  if (cookies.length === 0) throw new Error(`Sign-in failed (${response.status}). Is \`npm run dev\` running at ${base}?`);
  return cookies;
}

/** A JSON API caller with the session cookies; returns the response's `data`, throws on failure. */
export function api(base, cookies) {
  return caller(base, { Cookie: cookies.join('; ') });
}

/**
 * A JSON API caller for `base`: with `EMDASH_TOKEN` when it is set, otherwise
 * through the development bypass, which only a local site offers.
 */
export async function connect(base) {
  const token = process.env.EMDASH_TOKEN;
  const headers = Object.fromEntries(
    (process.env.EMDASH_HEADERS ?? '')
      .split('\n')
      .map((line) => line.split(/:(.*)/s).map((part) => part?.trim()))
      .filter(([name, value]) => name && value),
  );
  if (token) return caller(base, { ...headers, Authorization: `Bearer ${token}` });
  const { hostname } = new URL(base);
  if (hostname === 'localhost' || hostname === '127.0.0.1') return api(base, await signIn(base));
  const call = caller(base, headers);
  const me = await call('GET', '/_emdash/api/auth/me').catch(() => null);
  if (!me?.id) throw new Error(`Set EMDASH_TOKEN to an API token for ${base} (Settings > API Tokens).`);
  return call;
}

function caller(base, auth) {
  return async (method, path, body) => {
    const isForm = body instanceof FormData;
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...auth,
        'X-EmDash-Request': '1',
        ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || json.success === false) {
      throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(json.error ?? json).slice(0, 300)}`);
    }
    return json.data ?? json;
  };
}
