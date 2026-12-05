/**
 * Moves a database from the content model before issue #104 to the one in
 * seed/seed.json: pages, cells and updates.
 *
 * Before: `projects` (each at /projects/{slug}/), `services` and `supports`
 * (lists on the services and accelerator pages), and page sections that list
 * them. After: projects are `cells` at /cells/{slug}/ (partner is
 * stakeholders); services and supports are sections of their pages; the
 * accelerator page is the page `cells`, at /cells/; every page has a hero
 * colour and logo setting, read by the one page route (src/pages/[slug].astro).
 *
 * Steps, additive first, as "Evolve a deployed site's schema" asks
 * (https://docs.emdashcms.com/deployment/schema-evolution/). Definitions come
 * from seed/seed.json, so a migrated database has the model a fresh one gets.
 *  1. Schema: adds the new section types, the pages fields `hero_colour` and
 *     `hero_logo`, the `cells` collection and its relation with updates.
 *  2. Cells: copies each project (data, SEO, status, dates, its updates);
 *     `project_status` is `cell_status` and `partner` is `stakeholders`.
 *  3. Pages:
 *     - `accelerator` becomes `cells`; its Supports list becomes a List of
 *       items holding the supports, and an All cells section follows, headed
 *       as the projects page was;
 *     - a Services list becomes one Service section per service;
 *     - Featured projects becomes Featured cells;
 *     - each page gets the hero colour (and About the logo) its route gave it;
 *     - links to /accelerator/ and /projects/… lead to /cells/…, and the
 *       labels "Projects" and "All projects" become "Cells" and "All cells"
 *       (headings and link labels; words in rich text are left to editors);
 *     - the `projects` page is moved to the trash (/projects/ redirects to /cells/).
 *     A page published with no unpublished changes is published again; a page
 *     whose draft holds unpublished changes is changed in its draft only.
 *  4. Menus and reusable sections: the same links and labels; the menu link
 *     to /projects/ is removed (the cells page lists the cells).
 *  5. Clean-up, once nothing uses them: the Sections field allows only the
 *     seed's section types (EmDash retires the others,
 *     https://docs.emdashcms.com/guides/blocks/), and `projects`, `services`
 *     and `supports` are deleted with their entries and the old relation.
 *
 * Prints every change; changes nothing without --apply. Running it again does
 * only what is left. Take a database backup first (a D1 Time Travel bookmark).
 *
 *   node scripts/migrate/cells-and-pages.mjs [URL] [--apply]
 *
 * URL defaults to http://localhost:4321 (development bypass); a deployed site
 * takes EMDASH_TOKEN or a proxy that signs the requests (scripts/lib/emdash-api.mjs).
 */
import { readFile } from 'node:fs/promises';
import { connect } from '../lib/emdash-api.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const BASE = (args.find((arg) => !arg.startsWith('--')) ?? 'http://localhost:4321').replace(/\/$/, '');
const SEED = JSON.parse(await readFile(new URL('../../seed/seed.json', import.meta.url), 'utf8'));

/** The hero colour (and logo) each page's route gave it before. */
const HERO_STYLE = {
  about: { hero_colour: 'Black', hero_logo: true },
  accelerator: { hero_colour: 'Green' },
  cells: { hero_colour: 'Green' },
  contact: { hero_colour: 'Charcoal' },
  services: { hero_colour: 'Orange' },
  updates: { hero_colour: 'Gold' },
};
/** Whole-text labels that named projects. */
const LABELS = {
  Projects: 'Cells',
  'All projects': 'All cells',
  'News from the projects and the network will be listed here.': 'News from the cells and the network will be listed here.',
};
const OLD_COLLECTIONS = ['projects', 'services', 'supports'];
const NEW_TYPES = ['cell_showcase', 'cell_list', 'service'];

let call;
const say = (line) => console.log(`${APPLY ? '' : '[plan] '}${line}`);
const seedCollection = (slug) => SEED.collections.find((c) => c.slug === slug);
const seedBlock = (slug) => SEED.blockTypes.find((b) => b.slug === slug);

async function main() {
  call = await connect(BASE);
  console.log(`${BASE}${APPLY ? '' : ' (dry run: add --apply to make these changes)'}`);
  const exists = Object.fromEntries(
    await Promise.all(
      ['pages', 'cells', 'updates', ...OLD_COLLECTIONS].map(async (slug) => [slug, Boolean(await schemaOf(slug))]),
    ),
  );
  const fromProjects = exists.projects;

  await addSchema(exists);
  const cellIds = fromProjects ? await copyProjects() : {};
  const pending = await migratePages(fromProjects);
  await migrateMenus();
  await migrateSections();
  await cleanUp(exists, pending);
  console.log('\nDone.');
}

// 1. Schema ------------------------------------------------------------------

async function addSchema(exists) {
  const types = await call('GET', '/_emdash/api/schema/block-types');
  const have = new Set((types.items ?? types).map((type) => type.slug));
  for (const slug of NEW_TYPES) {
    if (have.has(slug)) continue;
    const { label, description, icon, category, versions } = seedBlock(slug);
    say(`add section type ${slug} ("${label}")`);
    if (APPLY) await call('POST', '/_emdash/api/schema/block-types', { slug, label, description, icon, category, fields: versions.at(-1).fields });
  }

  const pages = await schemaOf('pages');
  for (const slug of ['hero_colour', 'hero_logo']) {
    if (pages.fields.some((field) => field.slug === slug)) continue;
    await addField('pages', seedCollection('pages').fields.find((field) => field.slug === slug));
  }
  const want = seedCollection('pages').fields.map((field) => field.slug);
  const current = (APPLY ? await schemaOf('pages') : pages).fields.map((field) => field.slug);
  const order = [...want.filter((slug) => current.includes(slug)), ...current.filter((slug) => !want.includes(slug))];
  if (APPLY ? order.join() !== current.join() : !current.includes('hero_colour')) {
    say(`order the pages fields: ${order.join(', ')}`);
    if (APPLY) await call('POST', '/_emdash/api/schema/collections/pages/fields/reorder', { fieldSlugs: order });
  }
  // The new section types are allowed now; the old ones go in step 5.
  const layout = pages.fields.find((field) => field.slug === 'layout');
  const allowed = layout.validation?.allowedTypes ?? [];
  const missing = NEW_TYPES.filter((type) => !allowed.includes(type));
  if (missing.length) {
    say(`allow ${missing.join(', ')} in the Sections field`);
    if (APPLY) await setAllowed([...allowed, ...missing]);
  }

  const cells = seedCollection('cells');
  if (!exists.cells) {
    say(`add collection cells ("${cells.label}", ${cells.urlPattern})`);
    if (APPLY) {
      const { slug, label, labelSingular, description, urlPattern, supports } = cells;
      await call('POST', '/_emdash/api/schema/collections', { slug, label, labelSingular, description, urlPattern, supports });
    }
  }
  const cellFields = new Set(((exists.cells || APPLY) ? (await schemaOf('cells'))?.fields ?? [] : []).map((field) => field.slug));
  for (const field of cells.fields) if (field.type !== 'reference' && !cellFields.has(field.slug)) await addField('cells', field);

  const relation = SEED.relations.find((r) => r.slug === 'updates_cell');
  const relations = (await call('GET', '/_emdash/api/relations')).relations;
  if (!relations.some((r) => r.slug === relation.slug)) {
    say(`add relation ${relation.slug} (an update names its cell)`);
    if (APPLY) await call('POST', '/_emdash/api/relations', relation);
  }
  for (const [collection, field] of [
    ['updates', seedCollection('updates').fields.find((f) => f.slug === 'cell')],
    ['cells', cells.fields.find((f) => f.slug === 'updates')],
  ]) {
    const fields = (exists[collection] || APPLY) ? ((await schemaOf(collection))?.fields ?? []) : [];
    if (!fields.some((f) => f.slug === field.slug)) await addField(collection, field);
  }
  if (APPLY && cells.admin) await call('PUT', '/_emdash/api/schema/collections/cells', { admin: cells.admin });
}

async function addField(collection, field) {
  const { slug, label, type, required, defaultValue, validation } = field;
  say(`add field ${collection}.${slug} (${type}, "${label}")`);
  if (APPLY) await call('POST', `/_emdash/api/schema/collections/${collection}/fields`, { slug, label, type, required, defaultValue, validation: validation ?? null });
}

// 2. Cells -------------------------------------------------------------------

/** Copies every project to `cells`, with the updates that name it. Returns project ID to cell ID. */
async function copyProjects() {
  const cellIds = {};
  const cellsBySlug = new Map((await list('cells').catch(() => [])).map((item) => [item.slug, item.id]));
  for (const listed of await list('projects')) {
    const { item } = await call('GET', `/_emdash/api/content/projects/${listed.id}`);
    if (cellsBySlug.has(item.slug)) {
      cellIds[item.id] = cellsBySlug.get(item.slug);
      continue;
    }
    const pending = hasPendingDraft(item);
    const live = toCell(item.liveData ?? item.data);
    const updates = (item.references?.updates?.children ?? []).map((child) => child.id);
    say(`copy project ${item.slug} to cells (${item.status}${updates.length ? `, ${updates.length} update(s)` : ''}${pending ? ', with its unpublished draft' : ''})`);
    if (!APPLY) continue;
    const seo = item.seo && Object.fromEntries(Object.entries(item.seo).filter(([, value]) => value !== null));
    const { item: made } = await call('POST', '/_emdash/api/content/cells', {
      data: live,
      slug: item.slug,
      seo,
      createdAt: item.createdAt,
      publishedAt: item.publishedAt,
      references: { updates },
    });
    if (item.status === 'published') await call('POST', `/_emdash/api/content/cells/${made.id}/publish`, {});
    if (pending) {
      const { _rev } = await call('GET', `/_emdash/api/content/cells/${made.id}`);
      await call('PUT', `/_emdash/api/content/cells/${made.id}`, { data: toCell(item.data), _rev });
    }
    cellIds[item.id] = made.id;
  }
  return cellIds;
}

function toCell(data) {
  const fields = new Set(seedCollection('cells').fields.map((field) => field.slug));
  const { project_status, partner, ...rest } = data;
  const cell = { ...rest, cell_status: project_status, stakeholders: partner ?? null };
  return Object.fromEntries(Object.entries(cell).filter(([key]) => fields.has(key) && key !== 'updates'));
}

// 3. Pages -------------------------------------------------------------------

/** Returns the number of pages changed in their draft only. */
async function migratePages(fromProjects) {
  const supports = fromProjects ? await published('supports') : [];
  const services = fromProjects ? await published('services') : [];
  const pages = [];
  for (const listed of await list('pages')) pages.push((await call('GET', `/_emdash/api/content/pages/${listed.id}`)));
  const projectsPage = pages.find(({ item }) => item.slug === 'projects');
  const cellListHeading = rewrite(projectsPage?.item.data.heading || projectsPage?.item.data.title || 'Cells', []);

  let draftsOnly = 0;
  for (const { item, _rev } of pages) {
    if (item.slug === 'projects') continue;
    const notes = [];
    const data = structuredClone(item.data);
    const slug = item.slug === 'accelerator' ? 'cells' : item.slug;
    if (slug !== item.slug) notes.push(`slug ${item.slug} to ${slug} (/cells/)`);
    // A converted section is a new block: EmDash refuses to change the type of
    // a block it has stored ("cannot change an existing block's type").
    data.layout = (Array.isArray(data.layout) ? data.layout : []).flatMap((block) => {
      if (block._type === 'support_list') {
        notes.push(`Supports list to a List of items with ${supports.length} support(s)`);
        return [{ _type: 'item_list', _version: 1, _key: `${block._key}i`, heading: block.heading ?? null, note: block.note ?? null,
          items: supports.map(({ data: s }) => ({ title: s.title, summary: s.summary ?? null, detail: plainText(s.body) || null })) }];
      }
      if (block._type === 'service_list') {
        notes.push(`Services list to ${services.length} Service section(s)`);
        return services.map(({ data: s }, i) => ({ _type: 'service', _version: 1, _key: `${block._key}${i}`,
          list_heading: i === 0 ? (block.heading ?? null) : null, title: s.title, audience: s.audience ?? null,
          deliverables: s.deliverables ?? [], service_terms: s.service_terms ?? null, body: s.body ?? null }));
      }
      if (block._type === 'project_showcase') {
        notes.push('Featured projects to Featured cells');
        return [{ ...block, _type: 'cell_showcase', _key: `${block._key}c` }];
      }
      return [block];
    });
    if (slug === 'cells' && !data.layout.some((block) => block._type === 'cell_list')) {
      notes.push(`add an All cells section ("${cellListHeading}")`);
      data.layout.push({ _type: 'cell_list', _version: 1, _key: `${item.id}cells`, heading: cellListHeading, note: null });
    }
    for (const [field, value] of Object.entries(HERO_STYLE[item.slug] ?? {})) {
      if (data[field] == null || data[field] === false) {
        data[field] = value;
        notes.push(`${field} ${value}`);
      }
    }
    const rewrites = [];
    const result = rewrite(data, rewrites);
    notes.push(...rewrites);
    if (!notes.length) continue;

    const pending = hasPendingDraft(item);
    const publish = item.status === 'published' && !pending;
    if (pending) draftsOnly += 1;
    say(`page ${item.slug}: ${notes.join('; ')}${publish ? '; publish again' : pending ? '; draft only, it has unpublished changes' : ''}`);
    if (!APPLY) continue;
    await call('PUT', `/_emdash/api/content/pages/${item.id}`, { data: result, slug, _rev });
    if (publish) await call('POST', `/_emdash/api/content/pages/${item.id}/publish`, {});
  }
  if (projectsPage) {
    say('page projects: move to the trash (/projects/ redirects to /cells/, which lists the cells)');
    if (APPLY) await call('DELETE', `/_emdash/api/content/pages/${projectsPage.item.id}`);
  }
  if (draftsOnly) console.log(`${draftsOnly} page(s) changed in their draft only: publish them to show the change.`);
  return draftsOnly;
}

/**
 * Rewrites links and labels in any value; each change is noted. Text inside
 * rich text (a Portable Text span) keeps its words, which are the editor's to
 * change; only its links are rewritten.
 */
function rewrite(value, notes, prose = false) {
  if (typeof value === 'string') {
    const path = value.match(/^\/(accelerator|projects)(\/[^?#]*)?(.*)$/);
    if (path) {
      const rest = path[1] === 'projects' && path[2] && path[2] !== '/' ? path[2] : '/';
      const next = `/cells${rest}${path[3]}`;
      notes.push(`link ${value} to ${next}`);
      return next;
    }
    if (!prose && Object.hasOwn(LABELS, value)) {
      notes.push(`"${value}" to "${LABELS[value]}"`);
      return LABELS[value];
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => rewrite(item, notes, prose));
  if (value && typeof value === 'object') {
    const span = prose || value._type === 'span';
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item, notes, span)]));
  }
  return value;
}

// 4. Menus and reusable sections ----------------------------------------------

async function migrateMenus() {
  const menus = await call('GET', '/_emdash/api/menus');
  for (const { name } of menus.items ?? menus) {
    const menu = await call('GET', `/_emdash/api/menus/${name}`);
    for (const item of menu.items ?? []) {
      const url = item.customUrl ?? item.url;
      if (typeof url !== 'string') continue;
      if (/^\/projects\/?$/.test(url)) {
        say(`menu ${name}: remove "${item.label}" (${url})`);
        if (APPLY) await call('DELETE', `/_emdash/api/menus/${name}/items/${item.id}`);
        continue;
      }
      const notes = [];
      const next = rewrite(url, notes);
      if (next === url) continue;
      // The menu link keeps the name "Accelerator" (the owner's choice, issue #104).
      const label = item.label === 'Projects' ? 'Accelerator' : item.label;
      say(`menu ${name}: "${item.label}" (${url}) to "${label}" (${next})`);
      if (APPLY) await call('PUT', `/_emdash/api/menus/${name}/items/${item.id}`, { label, customUrl: next });
    }
  }
}

async function migrateSections() {
  const sections = await call('GET', '/_emdash/api/sections?limit=100');
  for (const section of sections.items ?? sections) {
    const notes = [];
    const content = rewrite(section.content, notes);
    if (!notes.length) continue;
    say(`reusable section ${section.slug}: ${notes.join('; ')}`);
    if (APPLY) await call('PUT', `/_emdash/api/sections/${section.slug}`, { content });
  }
}

// 5. Clean-up ----------------------------------------------------------------

async function cleanUp(exists) {
  const pages = await schemaOf('pages');
  const allowed = pages.fields.find((field) => field.slug === 'layout').validation?.allowedTypes ?? [];
  const final = SEED.collections.find((c) => c.slug === 'pages').fields.find((f) => f.slug === 'layout').validation.allowedTypes;
  if (APPLY) {
    const old = new Set(allowed.filter((type) => !final.includes(type)));
    const still = [];
    for (const listed of await list('pages')) {
      const { item } = await call('GET', `/_emdash/api/content/pages/${listed.id}`);
      for (const data of [item.data, item.liveData].filter(Boolean)) {
        for (const block of data.layout ?? []) if (old.has(block._type)) still.push(`${item.slug}: ${block._type}`);
      }
    }
    if (still.length) {
      console.log(`keep the old section types until no page uses them (${[...new Set(still)].join(', ')}); publish those pages, then run this again.`);
      return;
    }
  }
  const retire = allowed.filter((type) => !final.includes(type));
  if (retire.length || allowed.join() !== final.join()) {
    say(`Sections field allows ${final.join(', ')}${retire.length ? ` (retires ${retire.join(', ')})` : ''}`);
    if (APPLY) await setAllowed(final);
  }
  for (const slug of OLD_COLLECTIONS) {
    if (!exists[slug]) continue;
    say(`delete collection ${slug}, with its entries${slug === 'projects' ? ' and the relation updates_project' : ''}`);
    if (APPLY) await call('DELETE', `/_emdash/api/schema/collections/${slug}?force=true`);
  }
}

// Helpers --------------------------------------------------------------------

async function schemaOf(slug) {
  try {
    return (await call('GET', `/_emdash/api/schema/collections/${slug}?includeFields=true`)).item;
  } catch (error) {
    if (String(error.message).includes(' 404 ')) return null;
    throw error;
  }
}

async function setAllowed(types) {
  const layout = (await schemaOf('pages')).fields.find((field) => field.slug === 'layout');
  await call('PUT', '/_emdash/api/schema/collections/pages/fields/layout', { validation: { ...layout.validation, allowedTypes: types } });
}

/** Every entry of a collection, whatever its status. */
async function list(collection) {
  const items = [];
  let cursor;
  do {
    const page = await call('GET', `/_emdash/api/content/${collection}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

/** The published entries of a collection in their Position order, with their live values. */
async function published(collection) {
  const entries = [];
  for (const listed of await list(collection)) {
    if (listed.status !== 'published') continue;
    const { item } = await call('GET', `/_emdash/api/content/${collection}/${listed.id}`);
    entries.push({ ...item, data: item.liveData ?? item.data });
  }
  return entries.sort((a, b) => (a.data.order ?? Infinity) - (b.data.order ?? Infinity) || String(a.createdAt).localeCompare(String(b.createdAt)));
}

/** True when the entry's draft differs from what is published. For an Admin, `data` is the draft and `liveData` the published values. */
function hasPendingDraft(item) {
  return (
    Boolean(item.draftRevisionId && item.draftRevisionId !== item.liveRevisionId) &&
    item.liveData !== undefined &&
    JSON.stringify(item.data) !== JSON.stringify(item.liveData)
  );
}

/** The text of Portable Text, a paragraph per block. */
function plainText(blocks) {
  return (Array.isArray(blocks) ? blocks : [])
    .map((block) => (block.children ?? []).map((child) => child.text ?? '').join(''))
    .filter(Boolean)
    .join('\n\n');
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
