/**
 * Moves a set-up database to the cells model of 2027-01: the cells come from
 * the governance server, and EmDash keeps each one's cover, story and updates
 * (docs/relaunch/architecture.md, Cells). A fresh database gets the model from
 * seed/seed.json. Written for staging; remove it once it has run there.
 *
 *  1. Section types, from the seed: adds Grouped text, and gives Accelerator
 *     (`cell_showcase`) its second version. Adds the pages' Closing fields.
 *  2. Text: the home page's two service panels and accelerator section, the
 *     Services, accelerator and About pages, and the edits to Updates, Contact
 *     and the cell stories.
 *  3. Slugs: two cells take the slug of their cell file.
 *  4. Menus: the footer menus are the seed's.
 *  5. With --remove-fields: deletes the cell fields the site no longer reads,
 *     with what they hold, and makes the cover optional. EmDash can't change
 *     whether a stored field is required, so the cover is deleted and added
 *     again; on staging it holds only placeholder pictures. Run this once the
 *     code that needs it is live there, after a backup (a D1 Time Travel
 *     bookmark), and add the covers after it. It also deletes the "Closing
 *     band" widget area, which the pages' Closing fields replace.
 *  6. With --covers: uploads the pictures in scripts/migrate/covers/, each
 *     named for its cell, and makes them the cells' covers. Run it after
 *     --remove-fields, or with it.
 *
 * Prints every change; changes nothing without --apply. Running it again does
 * only what is left. An unpublished draft of a page it changes is replaced.
 *
 *   node scripts/migrate/governance-cells.mjs [URL] [--apply] [--remove-fields] [--covers]
 *
 * It signs in as scripts/lib/emdash-api.mjs describes.
 */
import { readdir, readFile } from 'node:fs/promises';
import { markdownToPortableText, portableTextToMarkdown } from 'emdash/client';
import { connect } from '../lib/emdash-api.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const BASE = (args.find((arg) => !arg.startsWith('--')) ?? 'http://localhost:4321').replace(/\/$/, '');
const SEED = JSON.parse(await readFile(new URL('../../seed/seed.json', import.meta.url), 'utf8'));
const REMOVED_FIELDS = ['summary', 'cell_status', 'logo', 'stakeholders', 'location', 'website', 'featured', 'order'];
const GOVERNANCE = 'https://governance.superbenefit.org';
const DISCORD = SEED.menus.find(({ name }) => name === 'footer-elsewhere').items.find(({ label }) => label === 'Discord').url;

const call = await connect(BASE);
const say = (line) => console.log(`${APPLY ? '' : '[plan] '}${line}`);
console.log(`${BASE}${APPLY ? '' : ' (dry run: add --apply to make these changes)'}`);

// The text -------------------------------------------------------------------

const text = markdownToPortableText;
const items = (...lines) => lines.map((item) => ({ item }));

const TRAINING = {
  provided: items('Help working out what your team needs', 'Introductions to trainers in our network', 'Workshops, advice and hands-on help'),
  cost: 'Fiat or crypto, priced per training',
};
const PROJECTS = {
  provided: items('Help defining the problem and the plan', 'Facilitation of projects and experiments', 'Apps and tools built with you'),
  cost: 'Fiat or crypto, starting at $5k USD',
};

/** The home page's green and orange panels, in that order. */
const HOME_PANELS = [
  {
    eyebrow: 'For teams and organizations',
    heading: 'Training & Capacity Building',
    text: 'Find the right people to train your team',
    items: TRAINING.provided,
    cost: TRAINING.cost,
    button_label: 'See training services',
    button_url: '/services/',
  },
  {
    eyebrow: 'For projects with a social purpose',
    heading: 'Project Design & Development',
    text: 'Plan, test and build with our team',
    items: PROJECTS.provided,
    cost: PROJECTS.cost,
    button_label: 'See project services',
    button_url: '/services/',
  },
];

const SERVICES_PAGE = [
  {
    _type: 'text_section',
    heading: 'How it works',
    body: text(`
Write to us about your team or project. We reply within a few days, then talk with you about what you need, who can help and what it costs.

You don’t need to join SuperBenefit to use a service. Teams that want to join can read about the [Peer to Peer Accelerator](/cells/).`),
    background: 'Charcoal',
  },
  {
    _type: 'service',
    list_heading: 'What we offer',
    title: 'Training & Capacity Building',
    audience: 'Teams and organizations that want to learn a skill or solve a problem.',
    deliverables: TRAINING.provided,
    service_terms: TRAINING.cost,
    body: text('Many people and teams in our network offer training. Tell us what your team wants to learn, and we introduce you to people who can teach it. Topics include technology, data and how teams work together.'),
  },
  {
    _type: 'service',
    title: 'Project Design & Development',
    audience: 'Projects that use technology for a social purpose.',
    deliverables: PROJECTS.provided,
    service_terms: PROJECTS.cost,
    body: text('We help you decide what to do, test it on a small scale and build it. You can start with an idea, a problem or a project that is already running.'),
  },
];

const HOME_ACCELERATOR = {
  heading: 'Peer to Peer Accelerator',
  intro: 'We help self-directed teams start, grow and support each other. Your team uses our infrastructure and controls its own money and decisions.',
  button_label: 'How to join',
  button_url: '/cells/',
  receives_heading: 'Your team receives',
  receives: items('Financial and legal infrastructure', 'Technical infrastructure', 'Hands-on help from other teams', 'Support with grant applications and reporting'),
  contributes_heading: 'Your team contributes',
  contributes: items('A share of running costs, based on use', 'Skills and time on other teams’ projects', 'Shared responsibility for running SuperBenefit DAO', 'Articles and guides on what you learn'),
  names_heading: 'Teams in the accelerator',
};

const ACCELERATOR_PAGE = [
  {
    _type: 'text_section',
    heading: 'How SuperBenefit is organized',
    body: text(`
**Cells** run their own projects, which share SuperBenefit’s purpose, and support each other’s work. They are the members of SuperBenefit DAO, a nonprofit registered in the Marshall Islands.

**The General Circle** is made up of delegates from the cells and from SuperBenefit. It handles work across cells, such as shared costs, legal filings and disputes.

**The community** is everyone who takes part in SuperBenefit. Its members agree to SuperBenefit’s values.`),
    link_label: 'See how each part works',
    link_url: `${GOVERNANCE}/`,
    background: 'Charcoal',
  },
  { _type: 'cell_list', heading: 'Cells' },
  {
    _type: 'grouped_text',
    heading: 'Your team receives',
    background: 'Cream',
    body: text(`
### Financial and legal infrastructure

**Registered nonprofit:** Your team can work as part of SuperBenefit DAO LLC, a registered nonprofit. A team that needs to sign its own agreements can set up a series, which is a part of the LLC that the team runs itself.

**Bank account:** Your team can keep its money in a bank account it shares with other teams, or in a dedicated account if it has a series. Either way, only your team decides how its money is used.

### Technical infrastructure

**Governance:** Your team can adapt our agreements and policies, discuss and track proposals on GitHub, and show its members and account on its own website.

**Knowledge:** The [Knowledge Garden](https://knowledge.superbenefit.org/) has articles, patterns and definitions about decentralized organizing. Your team can use them and publish its own.

**Coordination:** Your team can run its projects in SuperBenefit’s GitHub organization, talk with other cells on Discord, and ask the General Circle to organize work that several cells share.

**Website hosting:** SuperBenefit can host your team’s website, or your team can use its own hosting.

**App stores:** Your team will be able to publish apps through SuperBenefit’s accounts. This is coming soon.

### Hands-on help

Other cells can help with facilitation, coordination and project work. The General Circle helps new teams get set up.

### Support with grants

Cells work on grant applications together and share how they report to funders.`),
  },
  {
    _type: 'grouped_text',
    heading: 'Your team contributes',
    background: 'Charcoal',
    body: text(`
### A share of running costs

Cells share SuperBenefit DAO’s costs in proportion to what each one uses. The General Circle publishes the costs and each cell’s share. The [Resource Allocation Policy](${GOVERNANCE}/policies/operations/resource-allocation/) sets the yearly minimum for a team with a series.

### Skills and time

Other cells can ask your team for help, as you can ask them.

### Shared responsibility

The cells run SuperBenefit DAO together. Your team follows SuperBenefit’s agreements and policies, can have delegates in the General Circle, and gives its contributors a way to take part in the community.

### Articles and guides

Your team writes up what it learns for the [Knowledge Garden](https://knowledge.superbenefit.org/).`),
    note: text(`A cell can leave at any time and keep its money. The [Cell Policy](${GOVERNANCE}/policies/operations/cell-policy/) has the terms. They are being prepared for adoption in Revolution 3, the next version of SuperBenefit’s governance.`),
  },
  {
    _type: 'grouped_text',
    heading: 'How to join',
    background: 'Cream',
    numbered: true,
    body: text(`
### Talk to us

Tell us what your team does and needs. Your team’s work must align with SuperBenefit’s purpose. Your team also needs a multisig on Ethereum, which is a wallet that several people sign for.

### Make a proposal

Say what your team is for, how it works, what it asks for and what it will contribute. The General Circle, or the cells together, decides.

### Get set up

Fill in one form with your cell’s details. Your cell then shows on the governance site and this page.`),
  },
];

const ABOUT = [
  {
    _type: 'text_section',
    heading: 'Who we are',
    body: text(`
SuperBenefit is made up of self-directed teams called cells. Each cell runs its own projects, which share SuperBenefit’s purpose, and controls its own money and decisions.

The cells share infrastructure and support each other’s work.`),
    link_label: 'See how SuperBenefit is organized',
    link_url: '/cells/',
    background: 'Charcoal',
  },
  {
    _type: 'grouped_text',
    heading: 'What we do',
    background: 'Cream',
    body: text(`
### Peer to Peer Accelerator

We help self-directed teams start, grow and support each other. A team whose work aligns with SuperBenefit’s purpose can [join as a cell](/cells/).

### Services

We connect teams with training, and help plan and build projects with a social purpose. You don’t need to join SuperBenefit to [use a service](/services/).

### Knowledge Garden

The [Knowledge Garden](https://knowledge.superbenefit.org/) has our articles, patterns and definitions about decentralized organizing, and the case studies of our Reimagining Power Project.

### Governance

The [governance site](${GOVERNANCE}/) has our agreements, policies and proposals, and lists our members.`),
  },
];

/** The contact page's text beside the form. */
const CONTACT = {
  heading: 'Ask on Discord',
  body: text('Anyone can join our server and ask a question there.'),
  link_label: 'Join the Discord',
  link_url: DISCORD,
};

/** The band at the end of a page. */
const closing = (closing_heading, closing_text, closing_button_label, closing_button_url) => ({ closing_heading, closing_text, closing_button_label, closing_button_url });

/** A page or cell's changes: `seo` and `slug` replace, `data` takes the entry's data and returns the fields to change. */
const PAGES = {
  home: {
    seo: { description: 'SuperBenefit runs a peer to peer accelerator for self-directed teams, connects teams with training, and helps plan and build projects with a social purpose.' },
    data: ({ layout }) => ({
      second_button_label: 'See the teams',
      ...closing('Join us on Discord', 'Anyone can join the server to ask a question or meet people from our teams.', 'Join the Discord', DISCORD),
      layout: layout.map((block) => {
        if (block._type === 'cell_showcase') return { _type: 'cell_showcase', _version: 2, _key: block._key, ...HOME_ACCELERATOR };
        if (block._type === 'latest_updates') return { ...block, empty_text: 'Articles and news will be listed here.' };
        if (block._type !== 'offer_panel') return block;
        return { ...block, ...HOME_PANELS[layout.filter(({ _type }) => _type === 'offer_panel').indexOf(block)] };
      }),
    }),
  },
  cells: {
    seo: { description: 'How SuperBenefit is organized, which cells are members, what they receive and contribute, and how a team can join.' },
    data: ({ layout }) => ({
      eyebrow: null,
      heading: 'Peer to Peer Accelerator',
      intro: 'We help self-directed teams start, grow and support each other. Your team can use our nonprofit, bank account and technology, and controls its own money and decisions. We call these teams cells.',
      button_label: 'Talk to us about joining',
      button_url: '/contact/?topic=join',
      ...closing('Ask about joining', 'Write to us about your team, or ask how the accelerator works.', 'Write to us', '/contact/?topic=join'),
      layout: ACCELERATOR_PAGE.map((block, i) => ({
        _version: 1,
        _key: (block._type === 'grouped_text' ? null : layout.find(({ _type }) => _type === block._type)?._key) ?? `accelerator${i}`,
        ...block,
      })),
    }),
  },
  about: {
    seo: { description: 'SuperBenefit is a worker self-directed nonprofit made up of teams called cells. Read who we are and what we do.' },
    data: () => ({
      intro: 'A worker self-directed nonprofit made up of teams called cells.',
      ...closing('See what we are working on', 'The updates are articles and news from SuperBenefit and its cells.', 'Read the updates', '/updates/'),
      layout: ABOUT.map((block, i) => ({ _version: 1, _key: `about${i}`, ...block })),
    }),
  },
  services: {
    seo: { description: 'Training from people in SuperBenefit’s network, and help to plan, test and build projects with a social purpose.' },
    data: () => ({
      eyebrow: 'For teams and organizations',
      intro: 'We connect teams with training, and help plan and build projects with a social purpose.',
      button_url: '/contact/?topic=service',
      ...closing('Ask about a service', 'Tell us what your team wants to learn, or what your project needs.', 'Write to us', '/contact/?topic=service'),
      layout: SERVICES_PAGE.map((block, i) => ({ _version: 1, _key: `services${i}`, ...block })),
    }),
  },
  updates: {
    seo: { description: 'Articles and news from SuperBenefit and its cells, with search and a filter by cell.' },
    data: () => ({ intro: 'Articles and news from SuperBenefit and its cells.' }),
  },
  contact: {
    seo: { description: 'Write to SuperBenefit about a service or joining the Peer to Peer Accelerator, or ask a question.' },
    data: ({ layout }) => ({
      eyebrow: null,
      heading: 'Contact us',
      intro: 'Send us a message and we will reply by email within a few days.',
      layout: layout.map((block) => (block._type === 'contact_form' ? { ...block, ...CONTACT } : block)),
    }),
  },
};

const CELLS = {
  'all-in-for-sport': { slug: 'aifs', data: ({ body }) => ({ body: curly(body) }) },
  'dao-primitives': { data: ({ body }) => ({ body: curly(body) }) },
  'institute-for-community-sustainability': {
    slug: 'ics',
    data: ({ body }) => ({
      body: curly(replaceUnder(
        body,
        'With SuperBenefit, January to July 2025',
        `### With SuperBenefit, January to July 2025

As part of SuperBenefit's Reimagining Power Project, ICS set up a multisignature wallet and the ENS name theics.eth. The [case study](https://knowledge.superbenefit.org/docs/rpp/ics-experiment-case-study) is in the Knowledge Garden.

To fix something, register at [londonrepaircafe.ca](https://londonrepaircafe.ca). To volunteer, host a Repair Café or fund the work, write to [info@communitysustainability.ca](mailto:info@communitysustainability.ca).`,
      )),
    }),
  },
  'social-lean-canvas': {
    data: () => ({
      body: text(`
## What the Social Lean Canvas is

The Social Lean Canvas splits a purpose-driven venture into parts that can be worked on separately and fitted together into one business model. It builds on Alexander Osterwalder’s Business Model Canvas and Ash Maurya’s Lean Canvas.

It was created in 2013 by Rowan Yeoman, Dave Moskovitz and the Ākina Foundation. Its site says thousands of social entrepreneurs, universities, investors, accelerators and incubators have used it since.

### What it costs

The canvas is shared under the Creative Commons Attribution-ShareAlike 3.0 Unported licence, and the online SLC Mini Accelerator is free. Rowan Yeoman, its co-creator and founder, also works with ventures and with organizations that run support programs.

Start with the [SLC Mini Accelerator](https://programs.socialleancanvas.com/).`),
    }),
  },
  pacto: {
    data: () => ({
      body: text(`
## What Pacto is

Pacto is an app for teams and communities: encrypted chat rooms, with proposals, votes and a shared treasury that several people have to sign for.

[Download Pacto](https://covenant-gov.github.io/pacto-app/#download) or read the source at [github.com/covenant-gov/pacto-app](https://github.com/covenant-gov/pacto-app).`),
    }),
  },
};

/** Rich text with the curly apostrophes the rest of the site has. */
function curly(body) {
  return (body ?? []).map((block) => (block.children ? { ...block, children: block.children.map((child) => ({ ...child, text: child.text?.replaceAll("'", '’') })) } : block));
}

/** Rich text with one heading, and what stands under it up to the next heading, replaced. */
function replaceUnder(body, heading, markdown) {
  const isHeading = (block) => /^h\d$/.test(block.style);
  const from = (body ?? []).findIndex((block) => isHeading(block) && block.children.map((child) => child.text).join('') === heading);
  if (from < 0) return body;
  const next = body.findIndex((block, i) => i > from && isHeading(block));
  return [...body.slice(0, from), ...text(markdown), ...body.slice(next < 0 ? body.length : next)];
}

// The changes ----------------------------------------------------------------

await moveSchema();
for (const [slug, change] of Object.entries(PAGES)) await edit('pages', slug, change);
for (const [slug, change] of Object.entries(CELLS)) await edit('cells', slug, change);
await moveMenus();
if (args.includes('--remove-fields')) {
  await removeFields();
  await removeClosingArea();
}
if (args.includes('--covers')) await addCovers();
console.log('\nDone.');

async function moveSchema() {
  const have = new Map((await call('GET', '/_emdash/api/schema/block-types')).items.map((type) => [type.slug, type]));
  for (const { slug, label, description, icon, category, currentVersion, versions } of SEED.blockTypes) {
    const { fields } = versions.at(-1);
    const type = have.get(slug);
    if (!type) {
      say(`add section type "${label}"`);
      if (APPLY) await call('POST', '/_emdash/api/schema/block-types', { slug, label, description, icon, category, fields });
    } else if (type.currentVersion < currentVersion) {
      // A new version is stored inactive, then made the active one:
      // https://docs.emdashcms.com/guides/blocks/
      say(`section type "${label}": version ${currentVersion}`);
      if (!APPLY) continue;
      const path = `/_emdash/api/schema/block-types/${slug}`;
      const expectedFingerprint = type.versions.find(({ version }) => version === type.currentVersion).fingerprint;
      await call('PUT', path, { label, description, fields, breaking: true, expectedFingerprint });
      await call('POST', `${path}/versions/${currentVersion}/activate`, { expectedFingerprint });
    } else if (type.label !== label || type.description !== description) {
      say(`section type "${label}": description`);
      const active = type.versions.find(({ version }) => version === type.currentVersion);
      if (APPLY) await call('PUT', `/_emdash/api/schema/block-types/${slug}`, { label, description, expectedFingerprint: active.fingerprint });
    }
  }

  const seedOf = (slug) => SEED.collections.find((collection) => collection.slug === slug);
  const pages = (await schemaOf('pages')).fields;
  for (const { slug, label, type } of seedOf('pages').fields.filter((field) => !pages.some(({ slug }) => slug === field.slug))) {
    say(`pages: add the field "${label}"`);
    if (APPLY) await call('POST', '/_emdash/api/schema/collections/pages/fields', { slug, label, type });
  }
  const layout = pages.find((field) => field.slug === 'layout');
  const { allowedTypes } = seedOf('pages').fields.find((field) => field.slug === 'layout').validation;
  if (!same(layout.validation.allowedTypes, allowedTypes)) {
    say(`allow in the Sections field: ${allowedTypes.join(', ')}`);
    if (APPLY) await call('PUT', '/_emdash/api/schema/collections/pages/fields/layout', { validation: { ...layout.validation, allowedTypes } });
  }
  const cells = await schemaOf('cells');
  const { description, admin = {} } = seedOf('cells');
  if (cells.description !== description) {
    say('cells: description and list columns');
    if (APPLY) await call('PUT', '/_emdash/api/schema/collections/cells', { description, admin });
  }
}

async function edit(collection, slug, { data, seo, slug: newSlug }) {
  const entries = (await call('GET', `/_emdash/api/content/${collection}?limit=100`)).items;
  const listed = entries.find((entry) => entry.slug === slug || (newSlug && entry.slug === newSlug));
  if (!listed) return console.log(`${collection}/${slug}: not in the database, skipped`);
  const path = `/_emdash/api/content/${collection}/${listed.id}`;
  const { item, _rev } = await call('GET', path);
  const fields = data?.(item.data) ?? {};
  const changed = Object.keys(fields).filter((field) => !same(item.data[field], fields[field]));
  const body = {};
  if (changed.length) body.data = { ...item.data, ...fields };
  if (newSlug && item.slug !== newSlug) body.slug = newSlug;
  if (seo && item.seo?.description !== seo.description) body.seo = seo;
  if (!Object.keys(body).length) return;
  const draft = item.draftRevisionId && item.draftRevisionId !== item.liveRevisionId;
  say(`${collection}/${slug}: ${[...changed, body.slug && `slug ${body.slug}`, body.seo && 'search description'].filter(Boolean).join(', ')}${draft ? '; replaces its unpublished draft' : ''}`);
  if (!APPLY) return;
  await call('PUT', path, { ...body, _rev, migrateBlocks: true });
  if (item.status === 'published') await call('POST', `${path}/publish`, {});
}

async function moveMenus() {
  for (const { name, label, items: links } of SEED.menus) {
    const path = `/_emdash/api/menus/${name}`;
    const menu = await call('GET', path);
    const now = menu.items.map((item) => [item.label, item.customUrl ?? item.url]);
    if (menu.label === label && same(now, links.map((item) => [item.label, item.url]))) continue;
    say(`menu ${name}: ${links.map((item) => item.label).join(', ')}`);
    if (!APPLY) continue;
    if (menu.label !== label) await call('PUT', path, { label });
    for (const item of menu.items) await call('DELETE', `${path}/items/${item.id}`);
    for (const item of links) await call('POST', `${path}/items`, { type: item.type, label: item.label, customUrl: item.url });
  }
}

async function removeClosingArea() {
  const path = '/_emdash/api/widget-areas';
  if (!(await call('GET', path)).items.some(({ name }) => name === 'closing-band')) return;
  say('delete the widget area "Closing band"');
  if (APPLY) await call('DELETE', `${path}/closing-band`);
}

async function removeFields() {
  const path = '/_emdash/api/schema/collections/cells/fields';
  const { fields } = await schemaOf('cells');
  for (const { slug, label } of fields.filter((field) => REMOVED_FIELDS.includes(field.slug))) {
    say(`cells: delete the field "${label}" and what it holds`);
    if (APPLY) await call('DELETE', `${path}/${slug}`);
  }
  if (fields.find(({ slug }) => slug === 'cover').required) {
    say('cells: delete the field "Cover" and the pictures chosen in it, and add it again as optional');
    if (!APPLY) return;
    const { slug, label, type } = fields.find((field) => field.slug === 'cover');
    const order = fields.map((field) => field.slug).filter((field) => !REMOVED_FIELDS.includes(field));
    await call('DELETE', `${path}/cover`);
    await call('POST', path, { slug, label, type });
    await call('POST', `${path}/reorder`, { fieldSlugs: order });
  }
}

async function addCovers() {
  const folder = new URL('covers/', import.meta.url);
  const entries = (await call('GET', '/_emdash/api/content/cells?limit=100')).items;
  for (const filename of await readdir(folder)) {
    const [slug, extension] = filename.split('.');
    const listed = entries.find((entry) => entry.slug === slug || CELLS[entry.slug]?.slug === slug);
    if (!listed) {
      console.log(`cells/${slug}: not in the database, cover skipped`);
      continue;
    }
    const path = `/_emdash/api/content/cells/${listed.id}`;
    const { item, _rev } = await call('GET', path);
    if (item.data.cover?.filename === filename) continue;
    say(`cells/${slug}: cover ${filename}`);
    if (!APPLY) continue;
    const form = new FormData();
    form.append('file', new Blob([await readFile(new URL(filename, folder))], { type: `image/${extension === 'jpg' ? 'jpeg' : extension}` }), filename);
    const { id, width, height, mimeType, storageKey } = (await call('POST', '/_emdash/api/media', form)).item;
    await call('PUT', path, { data: { ...item.data, cover: { id, provider: 'local', filename, alt: '', width, height, mimeType, meta: { storageKey } } }, _rev });
    if (item.status === 'published') await call('POST', `${path}/publish`, {});
  }
}

async function schemaOf(slug) {
  return (await call('GET', `/_emdash/api/schema/collections/${slug}?includeFields=true`)).item;
}

/** Whether two values are the same, whatever the order of their keys, the keys of their blocks and links, and empty values. */
function same(a, b) {
  const plain = (value) =>
    Array.isArray(value)
      ? value[0]?._type === 'block'
        ? portableTextToMarkdown(value)
        : value.map(plain)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .filter((key) => key !== '_key' && value[key] != null && !(Array.isArray(value[key]) && !value[key].length))
              .sort()
              .map((key) => [key, plain(value[key])]),
          )
        : value;
  return JSON.stringify(plain(a ?? null)) === JSON.stringify(plain(b ?? null));
}
