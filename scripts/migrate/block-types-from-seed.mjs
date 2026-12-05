/**
 * Brings each page section type (block type) of a live database in line with
 * seed/seed.json: its label, description and fields. A seed applies only to an
 * empty database (docs/relaunch/architecture.md, Content model), so a change
 * to a section type in the seed reaches a set-up database through this script.
 *
 * It uses EmDash's block type API (`PUT /_emdash/api/schema/block-types/{slug}`,
 * emdash src/schema/block-type-registry.ts `updateBlockType`), which takes the
 * active version's fingerprint, so a type changed in the admin since it was read
 * is refused, not overwritten. Only compatible changes are made (new optional
 * fields, new labels); a change EmDash calls breaking (a removed field, a new
 * type for a field) is reported and left for a new version, which this script
 * does not make. Types missing from the database are added by the migration
 * that introduced them (scripts/migrate/cells-and-pages.mjs), not here.
 *
 * Usage (prints the plan; add --apply to make the changes; safe to run again):
 *   NODE_USE_ENV_PROXY=1 node scripts/migrate/block-types-from-seed.mjs https://feature-relaunch.home.superbenefit.dev [--apply]
 *   node scripts/migrate/block-types-from-seed.mjs http://localhost:4321 [--apply]
 * Signs in as cells-and-pages.mjs does (scripts/lib/emdash-api.mjs, connect).
 */
import { readFile } from 'node:fs/promises';
import { connect } from '../lib/emdash-api.mjs';

const BASE = process.argv[2];
const APPLY = process.argv.includes('--apply');
if (!BASE) {
  console.error('Usage: node scripts/migrate/block-types-from-seed.mjs <site URL> [--apply]');
  process.exit(1);
}
const SEED = JSON.parse(await readFile(new URL('../../seed/seed.json', import.meta.url), 'utf8'));

const call = await connect(BASE);
console.log(`${BASE}${APPLY ? '' : ' (dry run: add --apply to make these changes)'}`);
const say = (line) => console.log(`${APPLY ? '' : '[plan] '}${line}`);
// EmDash stores a field's keys in its own order, so compare with keys sorted.
const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
      : value;
const same = (a, b) => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));

let changed = 0;
for (const seed of SEED.blockTypes) {
  const found = await call('GET', `/_emdash/api/schema/block-types/${seed.slug}`).catch(() => null);
  const type = found?.item;
  if (!type) {
    console.log(`${seed.slug}: not in the database, skipped`);
    continue;
  }
  const active = type.versions.find((version) => version.version === type.currentVersion);
  const fields = seed.versions.find((version) => version.version === seed.currentVersion).fields;
  const body = { expectedFingerprint: active.fingerprint };
  const notes = [];
  if (type.label !== seed.label) {
    body.label = seed.label;
    notes.push(`label "${type.label}" to "${seed.label}"`);
  }
  if ((type.description ?? null) !== (seed.description ?? null)) {
    body.description = seed.description ?? null;
    notes.push('description');
  }
  if (!same(active.fields, fields)) {
    body.fields = fields;
    const before = new Map(active.fields.map((field) => [field.slug, field]));
    for (const field of fields) {
      const old = before.get(field.slug);
      if (!old) notes.push(`add field ${field.slug} ("${field.label}")`);
      else if (old.label !== field.label) notes.push(`field ${field.slug} "${old.label}" to "${field.label}"`);
      else if (!same(old, field)) notes.push(`field ${field.slug} settings`);
      before.delete(field.slug);
    }
    for (const slug of before.keys()) notes.push(`field ${slug} is not in the seed (EmDash will refuse this as breaking)`);
  }
  if (!notes.length) continue;
  changed += 1;
  say(`${seed.slug}: ${notes.join('; ')}`);
  if (APPLY) await call('PUT', `/_emdash/api/schema/block-types/${seed.slug}`, body);
}
console.log(changed ? '\nDone.' : 'Every section type matches the seed.');
