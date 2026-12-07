/**
 * Edit-mode coverage check: opens every route as a signed-in editor with
 * EmDash's Edit mode on and tests that each CMS value on the page can be
 * reached by EmDash's visual editor.
 *
 * Run after `fixture.mjs`, with `npm run dev` running:
 *
 *   node scripts/edit-mode/check.mjs [http://localhost:4321]
 *
 * EmDash's visual editor acts on elements that carry `data-emdash-ref`, which
 * a template adds by spreading an entry's `edit` proxy: `{...entry.edit}` for
 * the entry, `{...entry.edit.field}` for a field
 * (https://docs.emdashcms.com/reference/api/#contententry). A click goes to the
 * nearest ancestor with a field-level ref (`toolbar.ts` in `emdash`, the click
 * handler). For every fixture marker `[[collection/slug:field.path]]` on the
 * page this script finds that nearest field-level ref and requires it to name
 * the same entry and field. By the field's kind in EmDash's manifest:
 * - `string` and `text` (in-place text editing): the ref's element holds only
 *   text, because the toolbar edits a `text` field in place only when the
 *   element has no child elements and otherwise opens the admin;
 * - `portableText`: the value is inside a mounted inline editor;
 * - fields inside a block (`layout.{key}.…`, not in the manifest): any element;
 *   a click opens the admin at that field.
 * It also requires:
 * - an entry-level ref for every entry the page shows a field of;
 * - an `image` field ref around every CMS image;
 * - an inline editor for an empty rich text field (the `beta` cell's body);
 * - a click on any field's visible text reaches that field: at the middle of
 *   each line box of every field-level ref element, the topmost element's
 *   nearest field-level ref is that element's or one inside it, never another
 *   field's or none (nothing covers it);
 * - after moving between pages through the header, one admin window per click;
 * - <ClientRouter /> in the public render, and in none of the editor's
 *   renders that carry the toolbar (`?_edit` with Edit mode on or off).
 *
 * Exits 1 and lists what is missing when any check fails.
 */
import { chromium } from 'playwright-core';
import { signIn, api } from '../lib/emdash-api.mjs';

const BASE = process.argv[2] ?? 'http://localhost:4321';
const ROUTES = ['/', '/about/', '/cells/', '/services/', '/cells/alpha/', '/cells/beta/', '/updates/', '/updates/first/', '/contact/'];
const COLLECTIONS = ['pages', 'cells', 'updates'];

async function main() {
  const cookies = await signIn(BASE);
  const call = api(BASE, cookies);

  // Slug to database ID, to check that a ref names the right entry.
  const ids = {};
  for (const collection of COLLECTIONS) {
    const { items } = await call('GET', `/_emdash/api/content/${collection}?limit=100`);
    ids[collection] = Object.fromEntries(items.map((item) => [item.slug, item.id]));
  }

  // Field kinds, as the toolbar reads them (GET /_emdash/api/manifest).
  const manifest = await call('GET', '/_emdash/api/manifest');
  const kinds = {};
  for (const collection of COLLECTIONS) {
    kinds[collection] = Object.fromEntries(
      Object.entries(manifest.collections[collection].fields).map(([field, def]) => [field, def.kind]),
    );
  }

  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  // Reduced motion: the cells marquee stands still, so the hit test can aim at it.
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const { hostname } = new URL(BASE);
  await context.addCookies([
    ...cookies.map((pair) => {
      const [name, ...value] = pair.split('=');
      return { name, value: value.join('='), domain: hostname, path: '/' };
    }),
    // The cookie the toolbar's Edit switch sets (toolbar.ts); `?_edit` asks for a fresh editor render.
    { name: 'emdash-edit-mode', value: 'true', domain: hostname, path: '/' },
  ]);
  const page = await context.newPage();

  let failures = 0;
  for (const route of ROUTES) {
    const unhydrated = await open(page, `${BASE}${route}?_edit`);
    const result = await page.evaluate(inspect, { ids, kinds });
    const problems = [
      ...(result.editMode ? [] : ['the page is not in edit mode']),
      ...(unhydrated ? [`${unhydrated} island(s), such as inline editors, did not load`] : []),
      ...result.problems,
      ...(await page.evaluate(hitTest)),
    ];
    console.log(`${problems.length ? '✗' : '✓'} ${route}  ${result.markers} values, ${result.images} images`);
    for (const problem of problems) console.log(`    ${problem}`);
    failures += problems.length;
  }

  // An empty rich text field still offers an editor in edit mode (getEditMeta()).
  await open(page, `${BASE}/cells/beta/?_edit`);
  const emptyBody = await page.evaluate((id) => {
    return [...document.querySelectorAll('[data-emdash-ref]')].some((el) => {
      const ref = JSON.parse(el.getAttribute('data-emdash-ref'));
      return ref.collection === 'cells' && ref.id === id && ref.field === 'body' && el.querySelector('.emdash-inline-editor');
    });
  }, ids.cells.beta);
  console.log(`${emptyBody ? '✓' : '✗'} /cells/beta/  empty rich text field has an editor`);
  if (!emptyBody) failures += 1;

  // Moving between pages keeps one toolbar: a click on a section field opens
  // the admin once, not once per page visited (BaseLayout leaves out
  // <ClientRouter /> in edit mode, so the toolbar's script runs once per page).
  await context.addInitScript(() => {
    window.__opened = [];
    window.open = (url) => void window.__opened.push(url);
  });
  await open(page, `${BASE}/cells/?_edit`);
  for (const href of ['/about/', '/cells/']) {
    await page.locator(`header a[href="${href}"]`).first().click();
    await page.waitForURL(`**${href}`);
    await settle(page);
  }
  await page.evaluate(() => (window.__opened = []));
  await page.locator('.sec__note').first().click();
  await page.waitForTimeout(500);
  const opened = await page.evaluate(() => window.__opened.length);
  console.log(`${opened === 1 ? '✓' : '✗'} /cells/  after moving between pages, a click opens the admin ${opened} time(s)`);
  if (opened !== 1) failures += 1;

  // The router's marker tag (astro:transitions) in each render of one page.
  const routed = async (url, cookie) =>
    (await (await fetch(url, { headers: cookie ? { cookie } : {} })).text()).includes('name="astro-view-transitions-enabled"');
  const session = cookies.join('; ');
  const renders = [
    ['public', `${BASE}/about/`, '', true],
    ['editor, Edit mode off', `${BASE}/about/?_edit`, session, false],
    ['editor, Edit mode on', `${BASE}/about/?_edit`, `${session}; emdash-edit-mode=true`, false],
  ];
  for (const [name, url, cookie, want] of renders) {
    const ok = (await routed(url, cookie)) === want;
    console.log(`${ok ? '✓' : '✗'} /about/  ${name}: ${want ? 'has' : 'leaves out'} <ClientRouter />`);
    if (!ok) failures += 1;
  }

  await browser.close();
  if (failures) {
    console.log(`\n${failures} problem(s).`);
    process.exit(1);
  }
  console.log('\nEvery value can be reached by the visual editor.');
}

/**
 * Loads a page and waits for its islands to load: each inline editor island
 * (EmDash's InlinePortableTextEditor) holds a mounted editor, every other
 * island has hydrated (Astro removes its `ssr` attribute), and then the page
 * has not changed for half a second, since an editor fills in its text after
 * it mounts. Returns the number of islands not loaded after 30 seconds; their
 * values would be missing from the page, so they count as problems.
 */
async function open(page, url) {
  // Not `networkidle`: the contact page's Turnstile widget keeps the network busy.
  await page.goto(url, { waitUntil: 'load' });
  return settle(page);
}

/** Waits as `open` does, for a page already loading. */
async function settle(page) {
  const pending = () =>
    [...document.querySelectorAll('astro-island')].filter((island) =>
      island.getAttribute('component-export') === 'InlinePortableTextEditor'
        ? !island.querySelector('.emdash-inline-editor')
        : island.hasAttribute('ssr'),
    ).length;
  try {
    await page.waitForFunction(`(${pending})() === 0`, null, { timeout: 30_000 });
  } catch {
    // Reported by the caller.
  }
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        let timer = setTimeout(done, 500);
        const observer = new MutationObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(done, 500);
        });
        function done() {
          observer.disconnect();
          resolve();
        }
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        setTimeout(done, 10_000);
      }),
  );
  return page.evaluate(pending);
}

/** Runs in the page. */
function inspect({ ids, kinds }) {
  const MARKER = /\[\[([a-z_]+)\/([a-z0-9-]+):([a-z0-9_.]+)\]\]/g;
  const SKIP = '#emdash-toolbar, script, style, template, noscript, option, title';
  const refOf = (el) => {
    const raw = el.getAttribute && el.getAttribute('data-emdash-ref');
    return raw ? JSON.parse(raw) : null;
  };
  /** The nearest field-level ref and its element, as the toolbar's click handler finds them. */
  const fieldRef = (el) => {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const ref = refOf(node);
      if (ref && ref.field) return { ref, element: node };
    }
    return null;
  };
  const describe = (el) => `<${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? ` class="${el.className}"` : ''}>`;

  const problems = [];
  const shown = new Set();
  let markers = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || el.closest(SKIP)) continue;
    for (const [, collection, slug, path] of node.textContent.matchAll(MARKER)) {
      markers += 1;
      const id = ids[collection]?.[slug];
      shown.add(`${collection}:${id}`);
      const found = fieldRef(el);
      const want = `${collection}/${slug}:${path}`;
      if (!found) {
        problems.push(`${want} in ${describe(el)}: no field ref`);
        continue;
      }
      const { ref, element } = found;
      if (ref.collection !== collection || ref.id !== id || ref.field !== path) {
        const got = `${ref.collection}/${Object.keys(ids[ref.collection] ?? {}).find((s) => ids[ref.collection][s] === ref.id) ?? ref.id}:${ref.field}`;
        problems.push(`${want} in ${describe(el)}: nearest ref is ${got}`);
        continue;
      }
      const kind = kinds[collection]?.[path];
      if ((kind === 'string' || kind === 'richText') && element.children.length > 0) {
        problems.push(`${want}: its ref is on ${describe(element)}, which has child elements, so it is not edited in place`);
      }
      if (kind === 'portableText' && !el.closest('.emdash-inline-editor')) {
        problems.push(`${want}: rich text is not in an inline editor`);
      }
    }
  }

  let images = 0;
  for (const img of document.querySelectorAll('img')) {
    // CMS media only, not the site's own assets: served from, or transformed from, EmDash's media route.
    if (img.closest(SKIP) || !decodeURIComponent(img.currentSrc || img.src).includes('/_emdash/api/media/')) continue;
    images += 1;
    const found = fieldRef(img);
    const name = img.alt ? `"${img.alt}"` : img.src;
    if (!found) problems.push(`image ${name}: no field ref`);
    else if (kinds[found.ref.collection]?.[found.ref.field] !== 'image') {
      problems.push(`image ${name}: nearest ref is ${found.ref.collection}:${found.ref.field}, not an image field`);
    }
  }

  // Entry-level refs: the toolbar reads each entry's status and admin link from them.
  const entries = new Set(
    [...document.querySelectorAll('[data-emdash-ref]')]
      .map(refOf)
      .filter((ref) => ref && !ref.field)
      .map((ref) => `${ref.collection}:${ref.id}`),
  );
  for (const key of shown) {
    if (!entries.has(key)) {
      const [collection, id] = key.split(':');
      const slug = Object.keys(ids[collection] ?? {}).find((s) => ids[collection][s] === id);
      problems.push(`${collection}/${slug}: no entry ref`);
    }
  }

  const toolbar = document.getElementById('emdash-toolbar');
  return { editMode: toolbar?.getAttribute('data-edit-mode') === 'true', problems, markers, images };
}

/**
 * Runs in the page. For every element with a field-level ref, scrolls each of
 * its line boxes into view and asks which element a click at its middle would
 * reach (document.elementFromPoint), then walks up from there as the toolbar's
 * click handler does. Returns a problem for each line box whose click would go
 * to another field, or to none.
 */
async function hitTest() {
  const fieldOf = (el) => {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const raw = node.getAttribute && node.getAttribute('data-emdash-ref');
      if (raw && JSON.parse(raw).field) return node;
    }
    return null;
  };
  const label = (el) => {
    const ref = JSON.parse(el.getAttribute('data-emdash-ref'));
    return `${ref.collection}:${ref.field} <${el.tagName.toLowerCase()}> "${(el.textContent || '').trim().slice(0, 30)}"`;
  };
  const problems = [];
  const targets = [...document.querySelectorAll('[data-emdash-ref]')].filter(
    (el) => JSON.parse(el.getAttribute('data-emdash-ref')).field && !el.closest('#emdash-toolbar'),
  );
  for (const el of targets) {
    for (const [index] of [...el.getClientRects()].entries()) {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      await new Promise(requestAnimationFrame);
      const box = el.getClientRects()[index];
      if (!box || box.width < 1 || box.height < 1) continue;
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      // Off screen (a horizontally scrolled row) or hidden: not clickable here.
      if (!hit || getComputedStyle(el).visibility === 'hidden') continue;
      const reached = fieldOf(hit);
      if (reached !== el && !(reached && el.contains(reached))) {
        problems.push(`click on ${label(el)} reaches ${reached ? label(reached) : `no field (<${hit.tagName.toLowerCase()}>)`}`);
      }
    }
  }
  return problems;
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
