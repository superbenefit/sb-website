import assert from 'node:assert/strict';
import { glob, readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { HUMAN, governance, startSite } from './site.ts';
import type { Call } from './site.ts';

let site: Awaited<ReturnType<typeof startSite>>;
/** Addresses of the entries that visitors must not see. */
const unseen: string[] = [];

/** Text that must never reach a visitor. */
const SECRET = 'not for visitors';

async function fill(call: Call) {
  const form = new FormData();
  form.append('file', new Blob([await readFile('src/assets/sb-icon.jpg')], { type: 'image/jpeg' }), 'cover.jpg');
  const { id, width, height, mimeType, storageKey } = (await call('POST', '/_emdash/api/media', form)).item;
  const cover = { id, provider: 'local', alt: '', width, height, mimeType, meta: { storageKey } };
  const body = [{ _type: 'block', _key: 'b', style: 'normal', markDefs: [], children: [{ _type: 'span', _key: 's', text: 'Text', marks: [] }] }];

  const add = async (collection: string, slug: string, title: string, more = {}, references?: object) => {
    const fields = {
      pages: { heading: title },
      cells: { body },
      updates: { excerpt: title, cover, body },
    }[collection];
    const saved = await call('POST', `/_emdash/api/content/${collection}`, { slug, data: { title, ...fields, ...more }, references });
    return `/_emdash/api/content/${collection}/${saved.item.id}`;
  };
  // Alpha has an entry, Beta has none, and Gamma has only a draft. Delta's entry has no cell.
  governance.cells = ['alpha', 'beta', 'gamma'].map((slug) => ({ slug, state: 'set-up', name: `Cell ${slug}`, description: `About ${slug}` }));
  governance.cells.push({ slug: '0x1', state: 'detected', name: '0x1' });
  const publish = (entry: string) => call('POST', `${entry}/publish`, {});
  const hide = (collection: string, slug: string, entry: string) => {
    const prefix = collection === 'pages' ? '' : `/${collection}`;
    unseen.push(`${prefix}/${slug}/`, `${prefix}/${entry.split('/').at(-1)}/`);
  };

  for (const slug of ['home', 'about', 'updates']) await publish(await add('pages', slug, slug));
  await publish(await add('pages', 'cells', 'cells', { layout: [{ _type: 'cell_list', _version: 1, _key: 'list' }] }));
  const contact = await add('pages', 'contact', 'Contact', { layout: [{ _type: 'contact_form', _version: 1, _key: 'form' }] });
  await publish(contact);
  const cell = await add('cells', 'alpha', 'Alpha');
  await publish(cell);
  await add('cells', 'gamma', SECRET);
  const unlisted = await add('cells', 'delta', SECRET);
  await publish(unlisted);
  hide('cells', 'delta', unlisted);
  const about = { cell: [cell.split('/').at(-1)] };
  await publish(await add('updates', 'news', 'News', {}, about));

  // Published, but asked to stay out of search engines
  const quiet = await add('pages', 'quiet', 'Quiet');
  await call('PUT', quiet, { seo: { noIndex: true } });
  await publish(quiet);

  // Published, with a change that isn't
  const changed = await add('updates', 'changed', 'Changed', {}, about);
  await publish(changed);
  await call('PUT', changed, { data: { title: SECRET, excerpt: SECRET } });

  for (const collection of ['pages', 'cells', 'updates']) {
    hide(collection, 'draft', await add(collection, 'draft', SECRET, {}, collection === 'updates' ? about : undefined));
  }
  const scheduled = await add('updates', 'scheduled', SECRET, {}, about);
  await call('POST', `${scheduled}/schedule`, { scheduledAt: new Date(Date.now() + 86_400_000).toISOString() });
  hide('updates', 'scheduled', scheduled);
  const withdrawn = await add('updates', 'withdrawn', SECRET, {}, about);
  await publish(withdrawn);
  await call('POST', `${withdrawn}/unpublish`, {});
  hide('updates', 'withdrawn', withdrawn);
  const deleted = await add('updates', 'deleted', SECRET, {}, about);
  await publish(deleted);
  await call('DELETE', deleted);
  hide('updates', 'deleted', deleted);
}

before(async () => {
  site = await startSite(fill);
});
after(() => site?.stop());

const get = (path: string) => fetch(site.origin + path, { redirect: 'manual' });

const PUBLIC = ['/', '/about/', '/cells/', '/contact/', '/quiet/', '/cells/alpha/', '/cells/beta/', '/cells/gamma/', '/updates/', '/updates/news/', '/updates/changed/', '/updates/?cell=alpha'];

test('visitors see published entries only', async () => {
  for (const path of [...PUBLIC, '/updates/?q=visitors', '/sitemap.xml', '/sitemap-pages.xml', '/sitemap-cells.xml', '/sitemap-updates.xml']) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert.ok(!(await response.text()).includes(SECRET), path);
  }
  for (const path of unseen) {
    const response = await get(path);
    assert.equal(response.status, 404, path);
    assert.ok(!(await response.text()).includes(SECRET), path);
  }
});

test('the sitemap lists each published page at its own address, except the ones hidden from search engines', async () => {
  const locations = async (path: string) =>
    [...(await (await get(path)).text()).matchAll(/<loc>https:\/\/superbenefit\.org(.*?)<\/loc>/g)].map(([, location]) => location).sort();
  assert.deepEqual(await locations('/sitemap.xml'), ['/sitemap-cells.xml', '/sitemap-pages.xml', '/sitemap-updates.xml']);
  assert.deepEqual(await locations('/sitemap-pages.xml'), ['/', '/about/', '/cells/', '/contact/', '/updates/']);
  assert.deepEqual(await locations('/sitemap-cells.xml'), ['/cells/alpha/', '/cells/beta/', '/cells/gamma/']);
  assert.deepEqual(await locations('/sitemap-updates.xml'), ['/updates/changed/', '/updates/news/']);
  assert.match(await (await get('/quiet/')).text(), /<meta name="robots" content="noindex/);
});

test('old addresses lead to pages that exist', async () => {
  const old = {
    '/accelerator': '/cells/',
    '/projects/': '/cells/',
    '/support/': '/cells/',
    '/supports': '/cells/',
    '/projects/alpha/': '/cells/alpha/',
    '/home/?a=1': '/?a=1',
    '/updates/page/1/': '/updates/',
    '/sitemap-index.xml': '/sitemap.xml',
    '/sitemap-0.xml': '/sitemap.xml',
  };
  for (const [from, to] of Object.entries(old)) {
    const response = await get(from);
    assert.deepEqual([response.status, response.headers.get('location')], [301, to], from);
    assert.equal((await get(to)).status, 200, to);
  }
});

test('a stored page has a lifetime and is cleared when its content changes; a search is not stored', async () => {
  const cached = async (path: string) => (await get(path)).headers;
  for (const path of PUBLIC) {
    const headers = await cached(path);
    assert.match(headers.get('cloudflare-cdn-cache-control') ?? '', /^public, max-age=\d+/, path);
    assert.match(headers.get('cache-tag') ?? '', /(^|,)(pages|cells|updates)(,|$)/, path);
  }
  for (const path of ['/updates/?q=news', '/nope/']) assert.equal((await cached(path)).get('cloudflare-cdn-cache-control'), 'no-store', path);
});

test('without the governance server, visitors see the published cells, and the pages are not stored', async () => {
  governance.down = true;
  try {
    for (const path of ['/cells/', '/cells/alpha/']) {
      const response = await get(path);
      assert.deepEqual([response.status, response.headers.get('cloudflare-cdn-cache-control')], [200, 'no-store'], path);
      assert.match(await response.text(), /Alpha/, path);
    }
    assert.equal((await get('/cells/beta/')).status, 500);
  } finally {
    governance.down = false;
  }
});

let visitor = 0;
/** Posts the contact form as a new visitor, or as the one given. */
function send(fields: Record<string, string> = {}, ip = `192.0.2.${++visitor}`) {
  const form = new FormData();
  const message = { name: 'Ana', email: 'ana@example.org', message: 'Hello there', 'cf-turnstile-response': HUMAN, ...fields };
  for (const [name, value] of Object.entries(message)) form.set(name, value);
  return fetch(`${site.origin}/_actions/contact/`, { method: 'POST', body: form, headers: { Origin: site.origin, 'CF-Connecting-IP': ip } });
}

test('the contact form sends the message, with its markup made harmless', async () => {
  const response = await send({ name: '<b>Ana</b>', message: 'Hello <img src=x onerror=alert(1)>\nSecond line' });
  assert.equal(response.status, 200);
  const id = /u003C([\w-]+@mail\.superbenefit\.org)/.exec(await response.text())?.[1];
  const mail = async (kind: 'text' | 'html') => {
    // The local EMAIL binding writes what it would have sent, a moment after it answers
    for (let tries = 0; tries < 50; tries++) {
      for await (const file of glob(`.wrangler/tmp/email/*/email-${kind}/${id}.*`)) return readFile(file, 'utf8');
      await setTimeout(100);
    }
    throw new Error(`no ${kind} message ${id}`);
  };
  assert.match(await mail('text'), /From: <b>Ana<\/b> <ana@example\.org>\s+Hello <img/);
  const html = await mail('html');
  assert.match(html, /&lt;b&gt;Ana&lt;\/b&gt;.*Hello &lt;img src=x onerror=alert\(1\)&gt;\s*<br>Second line/s);
});

test('the contact form refuses bots, forged headers and floods', async () => {
  assert.equal((await send({ 'cf-turnstile-response': 'bot' })).status, 400);
  assert.equal((await send({ 'cf-turnstile-response': '' })).status, 400);
  assert.equal((await send({ subject: 'Hi\r\nBcc: everyone@example.org' })).status, 400);
  const flood = [];
  for (let i = 0; i < 6; i++) flood.push((await send({}, '198.51.100.1')).status);
  assert.deepEqual(flood, [200, 200, 200, 200, 200, 429]);
});

// Last, because the site has no database after it.
test('visitors get the error page when the database fails', async () => {
  await site.loseDatabase();
  for (const path of ['/', '/nowhere/']) {
    const response = await get(path);
    assert.equal(response.status, 500);
    assert.match(response.headers.get('cloudflare-cdn-cache-control') ?? '', /no-store/);
    assert.match(await response.text(), /Something went wrong/);
  }
});
