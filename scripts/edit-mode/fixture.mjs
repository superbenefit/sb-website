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

/** A `pages` entry: its hero fields (`true` for a marked text), then its sections; each block's text names its own path. */
function page(slug, title, fields, blocks) {
  const p = (path) => m('pages', slug, path);
  // The title shows only where the hero has no heading.
  const data = { title: `${title} ${p('title')}` };
  for (const field of HERO_FIELDS) {
    const value = fields[field] ?? null;
    data[field] = value === true ? `${title} ${field} ${p(field)}` : value;
  }
  data.layout = blocks.map(([key, type, extra = {}]) => {
    const block = { _type: type, _version: 1, _key: key };
    for (const [field, value] of Object.entries(extra)) {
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

  const project = (slug, extra) => {
    const p = (f) => m('projects', slug, f);
    return {
      slug,
      data: {
        title: `Project ${slug} ${p('title')}`,
        summary: `Project ${slug} summary, long enough for the sixty-character minimum ${p('summary')}`,
        project_status: 'active',
        cover: image(`Cover of ${slug}`),
        body: pt('b', `Project ${slug} body ${p('body')}`),
        partner: `Partner ${p('partner')}`,
        location: `Place ${p('location')}`,
        website: 'https://example.org/',
        featured: true,
        ...extra,
      },
    };
  };

  const projects = [project('alpha', { logo: image('Alpha logo'), order: 1 }), project('beta', { order: 2 })];
  const projectIds = {};
  for (const entry of projects) projectIds[entry.slug] = await upsert(call, 'projects', entry);

  const update = (slug, projectSlug) => {
    const p = (f) => m('updates', slug, f);
    return {
      slug,
      data: {
        title: `Update ${slug} ${p('title')}`,
        excerpt: `Update ${slug} excerpt ${p('excerpt')}`,
        cover: image(`Cover of ${slug}`),
        body: pt('b', `Update ${slug} body ${p('body')}`),
      },
      references: { project: projectSlug ? [projectIds[projectSlug]] : [] },
    };
  };
  for (const entry of [update('first', 'alpha'), update('second', null)]) await upsert(call, 'updates', entry);

  const s = (f) => m('services', 'advice', f);
  await upsert(call, 'services', {
    slug: 'advice',
    data: {
      title: `Advice ${s('title')}`,
      summary: `Advice summary ${s('summary')}`,
      service_type: `Type ${s('service_type')}`,
      audience: `Audience ${s('audience')}`,
      deliverables: [{ item: `Output one ${s('deliverables.0.item')}` }, { item: `Output two ${s('deliverables.1.item')}` }],
      service_terms: `Terms ${s('service_terms')}`,
      body: pt('b', `Advice body ${s('body')}`),
      order: 1,
    },
  });

  const su = (slug, f) => m('supports', slug, f);
  await upsert(call, 'supports', {
    slug: 'mentoring',
    data: { title: `Mentoring ${su('mentoring', 'title')}`, summary: `Mentoring summary ${su('mentoring', 'summary')}`, body: pt('b', `Mentoring body ${su('mentoring', 'body')}`), order: 1 },
  });
  // No body: in edit mode its empty rich text field must still offer an editor.
  await upsert(call, 'supports', {
    slug: 'funding',
    data: { title: `Funding ${su('funding', 'title')}`, summary: `Funding summary ${su('funding', 'summary')}`, order: 2 },
  });

  const items = (sub) => [0, 1].map((i) => ({ item: `Item ${i} ${sub(`${i}.item`)}` }));
  const named = (sub) => [0, 1].map((i) => ({ title: `Name ${i} ${sub(`${i}.title`)}`, summary: `Line ${i} ${sub(`${i}.summary`)}`, detail: `Detail ${i} ${sub(`${i}.detail`)}` }));
  const link = { link_label: true, link_url: '/about/' };
  const pages = [
    page('home', 'Home', HERO, [
      ['t', 'text_section', { section_label: true, heading: true, body: 'pt', ...link, background: 'Cream' }],
      ['o1', 'offer_panel', { eyebrow: true, heading: true, text: true, items, cost: true, button_label: true, button_url: '/services/' }],
      ['o2', 'offer_panel', { eyebrow: true, heading: true, text: true, items, cost: true, button_label: true, button_url: '/accelerator/' }],
      ['ps', 'project_showcase', { heading: true, ...link, link_url: '/projects/' }],
      ['lu', 'latest_updates', { heading: true, ...link, link_url: '/updates/', empty_heading: true, empty_text: true }],
    ]),
    page('about', 'About', HERO, [
      ['t', 'text_section', { section_label: true, heading: true, body: 'pt', ...link, background: 'Charcoal' }],
      ['il', 'item_list', { heading: true, note: true, items: named }],
    ]),
    page('accelerator', 'Accelerator', HERO, [
      ['sl', 'support_list', { heading: true, note: true }],
      ['t', 'text_section', { section_label: true, heading: true, body: 'pt' }],
    ]),
    page('services', 'Services', HERO, [
      ['svl', 'service_list', { heading: true }],
    ]),
    page('projects', 'Projects', SHORT_HERO, []),
    // No heading: the hero shows the page name, edited as the title.
    page('updates', 'Updates', { eyebrow: true, intro: true }, []),
    page('contact', 'Contact', SHORT_HERO, [
      ['cf', 'contact_form', { heading: true, body: 'pt', ...link }],
    ]),
  ];
  for (const entry of pages) await upsert(call, 'pages', entry);

  console.log('Fixture ready: 7 pages, 2 projects, 2 updates, 1 service, 2 supports.');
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
