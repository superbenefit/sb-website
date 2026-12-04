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
 *  2. For every page whose Sections hold a hero: copies its values into the
 *     fields and removes the hero from Sections, then publishes again a page
 *     that was published. A page with unpublished changes is left alone and
 *     reported (publish or discard them, then run again), so a draft is never
 *     published by this script.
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

  // 1. Fields.
  const schema = (await call('GET', '/_emdash/api/schema/collections/pages?includeFields=true')).item;
  const have = new Set(schema.fields.map((field) => field.slug));
  for (const field of FIELDS.filter((field) => !have.has(field.slug))) {
    say(`add field pages.${field.slug} (${field.type})`);
    if (APPLY) await call('POST', '/_emdash/api/schema/collections/pages/fields', { ...field, validation: null });
  }
  // The hero's fields after the page name, the sections last; any other field keeps its place.
  const rest = schema.fields.map((field) => field.slug).filter((slug) => slug !== 'title' && !FIELDS.some((f) => f.slug === slug));
  const order = ['title', ...FIELDS.map((field) => field.slug), ...rest];
  if (order.join() !== schema.fields.map((field) => field.slug).join()) {
    say(`order the fields: ${order.join(', ')}`);
    if (APPLY) await call('POST', '/_emdash/api/schema/collections/pages/fields/reorder', { fieldSlugs: order });
  }

  // 2. Entries.
  let left = 0;
  for (const listed of await allPages(call)) {
    const { item, _rev } = await call('GET', `/_emdash/api/content/pages/${listed.id}`);
    const layout = Array.isArray(item.data.layout) ? item.data.layout : [];
    const heroes = layout.filter((block) => block._type === 'hero');
    const name = item.slug ?? item.id;
    if (heroes.length === 0) continue;
    if (item.draftRevisionId && item.draftRevisionId !== item.liveRevisionId) {
      console.log(`skip ${name}: it has unpublished changes. Publish or discard them in the admin, then run this again.`);
      left += 1;
      continue;
    }
    const [hero, ...others] = heroes;
    if (others.length > 0) {
      console.log(`skip ${name}: it has ${heroes.length} heroes. Keep one in the admin, then run this again.`);
      left += 1;
      continue;
    }
    const clash = FIELDS.find(({ slug }) => item.data[slug] && hero[slug] && item.data[slug] !== hero[slug]);
    if (clash) {
      console.log(`skip ${name}: its ${clash.slug} field and its hero section differ. Clear one in the admin, then run this again.`);
      left += 1;
      continue;
    }
    const data = Object.fromEntries(FIELDS.map(({ slug }) => [slug, item.data[slug] || hero[slug] || null]));
    data.layout = layout.filter((block) => block !== hero);
    const published = item.status === 'published';
    say(`${name}: hero section to page fields (${FIELDS.filter(({ slug }) => data[slug]).map(({ slug }) => slug).join(', ')})${published ? ', publish again' : ''}`);
    if (!APPLY) continue;
    await call('PUT', `/_emdash/api/content/pages/${item.id}`, { data, _rev });
    if (published) await call('POST', `/_emdash/api/content/pages/${item.id}/publish`, {});
  }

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
