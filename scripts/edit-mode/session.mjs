/**
 * Local sign-in for the edit-mode scripts: EmDash's development bypass, which
 * finishes setup and signs in `dev@emdash.local` as Admin. It only works under
 * `astro dev` (https://docs.emdashcms.com/guides/authentication/).
 */

/** Finishes setup if needed and returns the session cookies as `name=value` pairs. */
export async function signIn(base) {
  // Applies seed/seed.json on a database whose setup is not complete; harmless after.
  await fetch(`${base}/_emdash/api/setup/dev-bypass`, { method: 'POST', headers: { 'X-EmDash-Request': '1' } });
  const response = await fetch(`${base}/_emdash/api/auth/dev-bypass?redirect=/`, { redirect: 'manual' });
  const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);
  if (cookies.length === 0) throw new Error(`Sign-in failed (${response.status}). Is \`npm run dev\` running at ${base}?`);
  return cookies;
}

/** A JSON API caller with the session; returns the response's `data`, throws on failure. */
export function api(base, cookies) {
  return async (method, path, body) => {
    const isForm = body instanceof FormData;
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Cookie: cookies.join('; '),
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
