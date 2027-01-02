/**
 * Edit-mode fixture: fills a local database with one entry for every route
 * and every displayed field, so `check.mjs` can test visual editing.
 *
 * Every text value carries a marker, `[[collection/slug:field.path]]`, that
 * names the field it is stored in. The check finds each marker on the page and
 * tests that the element showing it carries the matching `data-emdash-ref`.
 *
 * Local only: it signs in with EmDash's development bypass, which works only
 * under `astro dev` (https://docs.emdashcms.com/guides/authentication/). Run it
 * against a fresh local database (`.wrangler/state` removed) with
 * `npm run dev` running:
 *
 *   node scripts/edit-mode/fixture.mjs [http://localhost:4321]
 *
 * Entries that already exist (same slug) are updated and published again.
 */
import { readFile } from 'node:fs/promises';
import { signIn, api } from '../lib/emdash-api.mjs';

const BASE = process.argv[2] ?? 'http://localhost:4321';
const m = (collection, slug, path) => `[[${collection}/${slug}:${path}]]`;

/** One Portable Text paragraph. */
const pt = (key, text) => [
  { _type: 'block', _key: key, style: 'normal', markDefs: [], children: [{ _type: 'span', _key: `${key}s`, text, marks: [] }] },
];

/** A `pages` entry: its hero fields (`true` for a marked text) and hero style, then its sections; each block's text names its own path. */
function page(slug, title, fields, blocks) {
  const p = (path) => m('pages', slug, path);
  // The title shows only where the hero has no heading.
  const data = { title: `${title} ${p('title')}` };
  for (const field of HERO_FIELDS) {
    const value = fields[field] ?? null;
    data[field] = value === true ? `${title} ${field} ${p(field)}` : value;
  }
  data.hero_colour = fields.hero_colour ?? null;
  data.hero_logo = fields.hero_logo ?? false;
  data.layout = blocks.map(([key, type, extra = {}]) => {
    const { _version = 1, ...values } = extra;
    const block = { _type: type, _version, _key: key };
    for (const [field, value] of Object.entries(values)) {
      block[field] =
        value === true
          ? `${type} ${field} ${p(`layout.${key}.${field}`)}`
          : value === 'pt'
            ? pt(`${key}${field}`, `${type} ${field} ${p(`layout.${key}.${field}`)}`)
            : typeof value === 'function'
              ? value((sub) => p(`layout.${key}.${field}.${sub}`))
              : value;
    }
    return block;
  });
  return { slug, data };
}

const HERO = { eyebrow: true, heading: true, intro: true, button_label: true, button_url: '/contact/', second_button_label: true, second_button_url: '/about/' };
const HERO_FIELDS = ['eyebrow', 'heading', 'intro', 'button_label', 'button_url', 'second_button_label', 'second_button_url'];
const SHORT_HERO = { eyebrow: true, heading: true, intro: true };

async function main() {
  const session = await signIn(BASE);
  const call = api(BASE, session);

  // One image for every cover and logo.
  const form = new FormData();
  form.append('file', new Blob([await readFile(new URL('../../src/assets/sb-icon.jpg', import.meta.url))], { type: 'image/jpeg' }), 'fixture.jpg');
  const media = (await call('POST', '/_emdash/api/media', form)).item;
  const image = (alt) => ({
    id: media.id,
    provider: 'local',
    alt,
    width: media.width,
    height: media.height,
    mimeType: media.mimeType,
    meta: { storageKey: media.storageKey },
  });

  const cell = (slug, extra) => {
    const p = (f) => m('cells', slug, f);
    return {
      slug,
      data: {
        // Unmarked: the site shows the name from the governance server.
        title: `Cell ${slug}`,
        summary: `Cell ${slug} summary, long enough for the sixty-character minimum ${p('summary')}`,
        cell_status: 'active',
        cover: image(`Cover of ${slug}`),
        body: pt('b', `Cell ${slug} body ${p('body')}`),
        stakeholders: `Stakeholders ${p('stakeholders')}`,
        location: `Place ${p('location')}`,
        website: 'https://example.org/',
        featured: true,
        ...extra,
      },
    };
  };

  // Beta has no body: in edit mode its empty rich text field must still offer an editor.
  const cells = [cell('alpha', { logo: image('Alpha logo'), order: 1 }), cell('beta', { order: 2, body: null })];
  const cellIds = {};
  for (const entry of cells) cellIds[entry.slug] = await upsert(call, 'cells', entry);

  const update = (slug, cellSlug) => {
    const p = (f) => m('updates', slug, f);
    return {
      slug,
      data: {
        title: `Update ${slug} ${p('title')}`,
        excerpt: `Update ${slug} excerpt ${p('excerpt')}`,
        cover: image(`Cover of ${slug}`),
        body: pt('b', `Update ${slug} body ${p('body')}`),
      },
      references: { cell: cellSlug ? [cellIds[cellSlug]] : [] },
    };
  };
  for (const entry of [update('first', 'alpha'), update('second', null)]) await upsert(call, 'updates', entry);

  const items = (sub) => [0, 1].map((i) => ({ item: `Item ${i} ${sub(`${i}.item`)}` }));
  const named = (sub) => [0, 1].map((i) => ({ title: `Name ${i} ${sub(`${i}.title`)}`, summary: `Line ${i} ${sub(`${i}.summary`)}`, detail: `Detail ${i} ${sub(`${i}.detail`)}` }));
  const link = { link_label: true, link_url: '/about/' };
  const deliverables = (sub) => [0, 1].map((i) => ({ item: `Output ${i} ${sub(`${i}.item`)}` }));
  const service = { title: true, audience: true, deliverables, service_terms: true, body: 'pt' };
  const pages = [
    page('home', 'Home', HERO, [
      ['t', 'text_section', { section_label: true, heading: true, body: 'pt', ...link, background: 'Cream' }],
      ['o1', 'offer_panel', { eyebrow: true, heading: true, text: true, items, cost: true, button_label: true, button_url: '/services/' }],
      ['o2', 'offer_panel', { eyebrow: true, heading: true, text: true, items, cost: true, button_label: true, button_url: '/cells/' }],
      ['cs', 'cell_showcase', { _version: 2, heading: true, intro: true, button_label: true, button_url: '/cells/', receives_heading: true, receives: items, contributes_heading: true, contributes: items, names_heading: true }],
      ['lu', 'latest_updates', { heading: true, ...link, link_url: '/updates/', empty_heading: true, empty_text: true }],
    ]),
    page('about', 'About', { ...HERO, hero_colour: 'Black', hero_logo: true }, [
      ['t', 'text_section', { section_label: true, heading: true, body: 'pt', ...link, background: 'Charcoal' }],
    ]),
    page('cells', 'Cells', { ...HERO, hero_colour: 'Green' }, [
      ['t', 'text_section', { section_label: true, heading: true, body: 'pt', background: 'Charcoal' }],
      ['il', 'item_list', { heading: true, note: true, items: named }],
      ['cl', 'cell_list', { heading: true, note: true }],
      ['gt', 'grouped_text', { heading: true, body: 'pt', note: 'pt', numbered: true, background: 'Charcoal' }],
    ]),
    // Two services in a row: one list under the first one's heading.
    page('services', 'Services', { ...SHORT_HERO, hero_colour: 'Orange' }, [
      ['sv1', 'service', { list_heading: true, ...service }],
      ['sv2', 'service', service],
    ]),
    // No heading: the hero shows the page name, edited as the title.
    page('updates', 'Updates', { eyebrow: true, intro: true, hero_colour: 'Gold' }, []),
    page('contact', 'Contact', { ...SHORT_HERO, hero_colour: 'Charcoal' }, [
      ['cf', 'contact_form', { heading: true, body: 'pt', ...link }],
    ]),
  ];
  for (const entry of pages) await upsert(call, 'pages', entry);

  console.log(`Fixture ready: ${pages.length} pages, ${cells.length} cells, 2 updates.`);
}

/** Creates or updates the entry with this slug, then publishes it. Returns its ID. */
async function upsert(call, collection, { slug, data, references }) {
  const list = await call('GET', `/_emdash/api/content/${collection}?limit=100`);
  const existing = list.items.find((item) => item.slug === slug);
  const body = { data, ...(references ? { references } : {}) };
  const saved = existing
    ? await call('PUT', `/_emdash/api/content/${collection}/${existing.id}`, body)
    : await call('POST', `/_emdash/api/content/${collection}`, { slug, ...body });
  const id = (saved.item ?? saved).id;
  await call('POST', `/_emdash/api/content/${collection}/${id}/publish`, {});
  return id;
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
