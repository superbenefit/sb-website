/**
 * Moves each page's hero from a section into fields of the page (issue #102).
 *
 * The hero was a `hero` block in the `pages` Sections field (`layout`).
 * EmDash's visual editor saves only top-level fields from the page, so a
 * hero in a block could only be edited in the admin. Its values now live in
 * seven `pages` fields of the same names and types (eyebrow, heading, intro
 * and the two buttons), which the toolbar edits in place.
 *
 * Steps, in the order "Evolve a deployed site's schema" asks for, additive
 * first (https://docs.emdashcms.com/deployment/schema-evolution/):
 *  1. Adds the seven fields to `pages`, after the page name, if missing.
 *     A field of the same name and type that the database already has is
 *     reused and relabelled (staging kept the old page model's `eyebrow` and
 *     `intro`); the fields are ordered page name, hero, sections, the rest.
 *  2. For every page whose Sections hold a hero: copies its values into the
 *     fields, replacing what they held (the section was what the page
 *     showed), removes the hero from Sections and publishes again a page that
 *     was published. A page whose draft has unpublished changes is moved in
 *     its draft only and not published: the site shows its hero section until
 *     someone publishes it.
 *  3. Once no page holds a hero, removes `hero` from the Sections field's
 *     allowed types; EmDash retires it
 *     (https://docs.emdashcms.com/guides/blocks/).
 *
 * The site renders either form (src/utils/sections.ts), so it can run before
 * or after the code that reads the fields is deployed. Running it again does
 * only what is left. It prints its plan and changes nothing without --apply.
 *
 *   node scripts/migrate/hero-to-page-fields.mjs [URL] [--apply]
 *
 * URL defaults to http://localhost:4321 (signs in with the development
 * bypass). For a deployed site set EMDASH_TOKEN (scripts/lib/emdash-api.mjs).
 * Take a database backup first.
 */
import { connect } from '../lib/emdash-api.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const BASE = (args.find((arg) => !arg.startsWith('--')) ?? 'http://localhost:4321').replace(/\/$/, '');

/** The hero block's fields (seed/seed.json `blockTypes`, `hero`), as page fields. */
const FIELDS = [
  { slug: 'eyebrow', label: 'Small line above the heading', type: 'string' },
  { slug: 'heading', label: 'Heading', type: 'string' },
  { slug: 'intro', label: 'Introduction', type: 'text' },
  { slug: 'button_label', label: 'Button text', type: 'string' },
  { slug: 'button_url', label: 'Button link', type: 'string' },
  { slug: 'second_button_label', label: 'Second button text', type: 'string' },
  { slug: 'second_button_url', label: 'Second button link', type: 'string' },
];

async function main() {
  const call = await connect(BASE);
  const say = (line) => console.log(`${APPLY ? '' : '[plan] '}${line}`);
  console.log(`${BASE}${APPLY ? '' : ' (dry run: add --apply to make these changes)'}`);

  // 1. Fields. A field of the same name that a database already has (staging
  // kept the old page model's `eyebrow` and `intro`) is reused when its type
  // matches, and given the hero's label.
  const schema = (await call('GET', '/_emdash/api/schema/collections/pages?includeFields=true')).item;
  const existing = new Map(schema.fields.map((field) => [field.slug, field]));
  for (const field of FIELDS) {
    const have = existing.get(field.slug);
    if (!have) {
      say(`add field pages.${field.slug} (${field.type}, "${field.label}")`);
      if (APPLY) await call('POST', '/_emdash/api/schema/collections/pages/fields', { ...field, validation: null });
    } else if (have.type !== field.type) {
      throw new Error(`pages.${field.slug} exists as ${have.type}, not ${field.type}. Rename or remove it in the admin first.`);
    } else if (have.label !== field.label) {
      say(`relabel field pages.${field.slug}: "${have.label}" to "${field.label}"`);
      if (APPLY) await call('PUT', `/_emdash/api/schema/collections/pages/fields/${field.slug}`, { label: field.label, validation: have.validation ?? null });
    }
  }
  // The page name, the hero's fields, the sections, then any other field.
  const heroSlugs = FIELDS.map((field) => field.slug);
  const others = schema.fields.map((field) => field.slug).filter((slug) => slug !== 'title' && slug !== 'layout' && !heroSlugs.includes(slug));
  const order = ['title', ...heroSlugs, 'layout', ...others];
  if (order.join() !== schema.fields.map((field) => field.slug).join()) {
    say(`order the fields: ${order.join(', ')}`);
    if (APPLY) await call('POST', '/_emdash/api/schema/collections/pages/fields/reorder', { fieldSlugs: order });
  }

  // 2. Entries. The hero section's values replace whatever the fields hold:
  // until now the section was what the page showed. For an Admin the content
  // API gives the draft in `data` and the published values in `liveData`.
  let left = 0;
  let draftsWithHero = 0;
  for (const listed of await allPages(call)) {
    const { item, _rev } = await call('GET', `/_emdash/api/content/pages/${listed.id}`);
    const layout = Array.isArray(item.data.layout) ? item.data.layout : [];
    const heroes = layout.filter((block) => block._type === 'hero');
    const name = item.slug ?? item.id;
    if (heroes.length === 0) continue;
    if (heroes.length > 1) {
      console.log(`skip ${name}: it has ${heroes.length} hero sections. Keep one in the admin, then run this again.`);
      left += 1;
      continue;
    }
    const [hero] = heroes;
    const data = Object.fromEntries(FIELDS.map(({ slug }) => [slug, hero[slug] || null]));
    data.layout = layout.filter((block) => block !== hero);
    const replaced = FIELDS.filter(({ slug }) => item.data[slug] && item.data[slug] !== data[slug]).map(
      ({ slug }) => `${slug} "${String(item.data[slug]).slice(0, 60)}"`,
    );
    // A draft that differs from the published page holds someone's unpublished
    // work: move its hero too, but leave publishing it to them.
    const pending =
      Boolean(item.draftRevisionId && item.draftRevisionId !== item.liveRevisionId) &&
      item.liveData !== undefined &&
      JSON.stringify(item.data) !== JSON.stringify(item.liveData);
    const publish = item.status === 'published' && !pending;
    say(
      `${name}: hero section to page fields (${FIELDS.filter(({ slug }) => data[slug]).map(({ slug }) => slug).join(', ')})` +
        (replaced.length ? `; replaces ${replaced.join(', ')}` : '') +
        (publish ? '; publish again' : pending ? '; draft only, it has unpublished changes (the live page keeps its hero section until the draft is published)' : ''),
    );
    if (pending) draftsWithHero += 1;
    if (!APPLY) continue;
    await call('PUT', `/_emdash/api/content/pages/${item.id}`, { data, _rev });
    if (publish) await call('POST', `/_emdash/api/content/pages/${item.id}/publish`, {});
  }
  if (draftsWithHero) console.log(`${draftsWithHero} page(s) moved in their draft only; the site shows their hero section until they are published.`);

  // 3. Retire the block type.
  const sections = schema.fields.find((field) => field.slug === 'layout');
  const allowed = sections?.validation?.allowedTypes ?? [];
  if (allowed.includes('hero')) {
    if (left > 0) {
      console.log(`keep hero in the Sections field's allowed types until every page is moved (${left} left).`);
    } else {
      say("remove hero from the Sections field's allowed types");
      if (APPLY) {
        await call('PUT', '/_emdash/api/schema/collections/pages/fields/layout', {
          validation: { ...sections.validation, allowedTypes: allowed.filter((type) => type !== 'hero') },
        });
      }
    }
  }
  console.log(left ? `\n${left} page(s) still hold a hero.` : '\nDone.');
  if (left) process.exit(1);
}

/** Every `pages` entry, whatever its status. */
async function allPages(call) {
  const items = [];
  let cursor;
  do {
    const page = await call('GET', `/_emdash/api/content/pages?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
