# EmDash and Astro audit: page layouts, content model and visual editing

Audit of `feature/relaunch` (EmDash 1.6.0, Astro 7.4) against the official EmDash docs, the official
EmDash templates and agent skills, and the Astro docs, as of 2026-12-03. Every claim about EmDash or
Astro links its source. Template paths refer to [`emdash-cms/emdash`](https://github.com/emdash-cms/emdash)
`templates/` at commit `f911ced` (EmDash `main`, 1.7.0 in development), and the skill to
[`emdash-cms/skills`](https://github.com/emdash-cms/skills) `skills/building-emdash-site/`.

> **Follow-up:** the diagnosis, reproduction and fix plan are tracked in
> [superbenefit/sb-website#102](https://github.com/superbenefit/sb-website/issues/102). Its proposal
> supersedes "Recommended content model" and "Order of work" below. It adds one finding made after
> this audit: a nested ref such as `{...page.edit[`layout.${block._key}.heading`]}` opens the admin
> with that block field focused, so section fields get precise click-to-edit without a schema change.
>
> **Status (2026-12-04, branch `claude/awesome-archimedes-a3uhq3`):** D1, D3 and D4 fixed (every CMS
> value carries its ref; section fields use nested refs, sections carry the `layout` ref; empty rich
> text keeps its editor). D2 fixed for the hero, which is now fields of the page
> (moved on staging by a one-off script, since removed); other section copy stays in
> blocks and opens the admin at its field. D5, D6 and D7 fixed. D9 fixed: editor renders leave out
> `<ClientRouter />`, because the toolbar's inline script re-ran on every soft navigation and doubled
> its handlers. D8 is unchanged (a decision, not a defect). `npm run edit-mode:check`
> tests all of this.
>
> **Issue #104 (2026-12-05):** D10 and D11 resolved by the new content model. `services` and
> `supports` are gone (services are sections of the Services page), so no collection has an SEO panel
> without a page. Every page but home and the updates index is one `[slug].astro` route with a Hero
> colour select and a Show the logo switch on the page, as the page layouts guide describes, so an
> editor adds a page without a code change.

## Summary

The site's structure matches EmDash's documented patterns: a `pages` collection with a `blocks` field
rendered through `<Blocks>` and `defineBlockComponents()`, plus one collection per kind of content,
menus, a widget area, cache hints and `toolbar: "client"`. Most of the code is close to the docs.

Visual editing fails on most of the site for two reasons. Neither is an EmDash bug, and an upgrade
will not fix either:

1. **The templates never add EmDash's edit annotations.** EmDash makes a field editable on the page
   only where the template spreads `{...entry.edit.field}` onto the element that shows it. Rich text
   (`portableText`) fields are the one exception: they are found automatically. Nothing in `src/` uses
   `entry.edit`, so only the `body` fields can be edited on the page.
2. **Most of the editable copy is inside a `blocks` field**, and the visual editor cannot reach
   inside one. It saves whole top-level fields only, and for a `blocks` field it opens the admin.
   The hero heading and intro (the ledes), section headings, text sections and offer panels are all
   inside the `pages` entry's `layout` field.

The official templates that use blocks have the same limit and handle it the same way: page-building
blocks are edited in the admin, and on-page editing is kept for top-level fields. So the fix is mostly
to model content for that rule from the start, not to patch individual components. See
[Recommended content model](#recommended-content-model).

## How EmDash expects content to be rendered

### Visual editing is opt-in, per element, per top-level field

- Query results carry an `edit` proxy. "Spread it onto elements to enable inline editing:
  `{...entry.edit.title}`. Outside edit mode, it produces no output."
  ([API reference, ContentEntry](https://docs.emdashcms.com/reference/api/#contententry))
- The preview guide's complete page spreads `{...entry.edit}` on the `<article>` and
  `{...entry.edit.title}` on the `<h1>`: "these add `data-emdash-ref` attributes that enable visual
  editing for authenticated editors."
  ([Preview, Complete example](https://docs.emdashcms.com/guides/preview/#complete-example))
- The agent skill: "Entries include `edit` attributes for inline editing. Spread them onto the element
  that displays the field." (`references/querying-and-rendering.md`, Visual Editing Attributes)
- Entries loaded as references carry "an `edit` proxy scoped to the referenced entry, so clicking a
  card in visual editing opens the entry the card is about."
  ([Querying content, references](https://docs.emdashcms.com/guides/querying-content/))
- Rich text is the exception. In edit mode, EmDash tags each top-level `portableText` value, and
  `<PortableText>` then renders the inline editor instead of HTML. An empty rich text field still
  carries the tag, so a template can render an editor for it
  ([`getEditMeta()`](https://docs.emdashcms.com/reference/api/#geteditmeta): "Detecting an empty field
  that still renders its inline editor in edit mode").

What the toolbar does on a click, from the EmDash 1.6.0 source
(`node_modules/emdash/src/visual-editing/toolbar.ts`, click handler near the end of the file):

| Field kind under the click | What happens |
| --- | --- |
| `string` | Edited in place (contenteditable) |
| `text` (manifest kind `richText`) | Edited in place |
| `image` | Image popover: library, upload, alt text |
| `portableText` | Handled by `<PortableText>`'s inline editor |
| anything else (`blocks`, `repeater`, `select`, `url`, `reference` …) | Opens the entry in the admin |
| an element with no annotation | Nothing |

A save sends `PUT /_emdash/api/content/{collection}/{id}` with `{ data: { [field]: value } }`, which
replaces one **top-level** field (`toolbar.ts`, `saveField`). Nothing addresses a path such as
`layout[2].heading`, and rich text is only tagged at the top level of an entry
(`src/query.ts`, `tagEditableFields`). The same is true on EmDash `main`
(`packages/core/src/visual-editing/toolbar.ts`, which notes that "Threads anchor to top-level fields").

### Blocks are for composition, edited in the admin

- [Blocks](https://docs.emdashcms.com/guides/blocks/): "A `blocks` field stores an ordered page
  composition … Editors add and reorder blocks in the content editor."
- [Page layouts](https://docs.emdashcms.com/guides/page-layouts/): use a `select` field for a page
  template, and "a `blocks` field when editors need to compose and reorder several sections within
  one page."
- Inside a block, references, JSON, slugs and nested blocks are not supported
  ([Blocks, Supported nested fields](https://docs.emdashcms.com/guides/blocks/#supported-nested-fields)).
  A block therefore cannot point at an entry, so content that has to be shared or linked belongs in a
  collection.

What the official templates do with blocks:

- **Marketing** (`templates/marketing-cloudflare`): `pages` = `title` + `content` (blocks). The hero is
  a block, as on this site. `PageView.astro` wraps the blocks in `{...page.edit.content}`, so a click
  on any section opens the page in the admin, and annotates `title` where it shows it. Block
  components get no edit annotations.
- **Portfolio** (`templates/portfolio-cloudflare`): `pages` = `title` + `content` (portableText) +
  `layout` (blocks). `title` and `content` are edited on the page (`{...page.edit.title}`,
  `{...page.edit.content}`). `layout` is wrapped in `{...page.edit.layout}`. Collection fields are
  annotated everywhere they appear, including cards (`ProjectCard.astro` takes an `edit` prop). An
  empty `content` is still rendered in edit mode, checked with `getEditMeta()`.
- **Blog** and **Starter**: every displayed field is annotated: `title`, `excerpt`, `featured_image`,
  `content`. This includes list cards (`PostCard.astro`).

## Audit findings

### What follows the docs

- `live.config.ts` registers `emdashLoader()`, as the [existing-project setup](https://docs.emdashcms.com/existing-project/) shows.
- `output: 'server'` and no `getStaticPaths` for CMS content (skill, Common Gotchas 5).
- `pages.layout` blocks rendered with `<Blocks>` and `defineBlockComponents<PageLayoutBlock>()` ([Blocks](https://docs.emdashcms.com/guides/blocks/#render-the-composition)). Block field names follow the editor-layout conventions: `heading`, `{base}_label` + `{base}_url`, `eyebrow` ([Name fields for the editor layout](https://docs.emdashcms.com/guides/blocks/#name-fields-for-the-editor-layout)).
- `/home` 301s to `/` and keeps the query string, as in the marketing template's `pages/home.astro`.
- Cache hints passed to `Astro.cache.set()` for entries, collections, settings, menus and the widget area ([Route caching](https://docs.emdashcms.com/deployment/route-caching/); skill, Common Gotchas 4).
- `toolbar: 'client'` behind Workers Cache: the documented choice for a shared cache ([Configuration, toolbar](https://docs.emdashcms.com/reference/configuration/#toolbar)).
- Images through EmDash's `<Image>` (`ImageSlot.astro`); stored links through `sanitizeHref()`.
- Rich text through EmDash's `<PortableText>` with replaced renderers ([Portable Text components](https://docs.emdashcms.com/plugins/creating-native-plugins/portable-text-components/)).
- Relations read with `getEmDashEntry(…, { references })` and paged with `getEmDashReferences()` ([Querying content](https://docs.emdashcms.com/guides/querying-content/)).
- Head through `createPublicPageContext()` and `<EmDashHead>`; titles and descriptions through `getSeoMeta()` ([SEO](https://docs.emdashcms.com/guides/seo/)).

### Deviations

| # | Finding | Where | Docs | Effect |
| --- | --- | --- | --- | --- |
| D1 | No `entry.edit` annotations anywhere | all of `src/` | [API, ContentEntry](https://docs.emdashcms.com/reference/api/#contententry); [Preview, Complete example](https://docs.emdashcms.com/guides/preview/#complete-example) | Only `body` fields are editable on the page. Titles, project `summary`, update `excerpt`, covers and logos are not, on any page. The toolbar finds no entry on page-built pages, so it has no status and no "open in admin" target |
| D2 | All page copy is inside `pages.layout` | `seed/seed.json`, `src/utils/sections.ts`, `src/components/blocks/*` | [Blocks](https://docs.emdashcms.com/guides/blocks/); templates above | Ledes, section headings, text sections and offer panels can only be edited in the admin. Even the official templates' blocks can't be edited on the page |
| D3 | The `layout` blocks are not wrapped in `{...page.edit.layout}` | `src/components/blocks/PageSections.astro` | marketing `PageView.astro`; portfolio `PageView.astro`, `pages/index.astro` | Clicking a section does nothing, where the templates open the page in the admin |
| D4 | An empty rich text field is not rendered in edit mode | `src/components/rich-text/RichText.astro:45` (`value && value.length > 0`) | [`getEditMeta()`](https://docs.emdashcms.com/reference/api/#geteditmeta); portfolio `PageView.astro` | An empty `body` can't be filled in on the page |
| D5 | Query errors are not thrown | `src/utils/sections.ts:96`, `src/pages/projects/[slug].astro:46`, `projects/index.astro:29`, `blocks/ProjectShowcase.astro:20`, `ServiceList.astro:22`, `SupportList.astro:18`, `LatestUpdates.astro:22`; logged only in `updates/[...slug].astro:39`, `utils/updates.ts:43,66,159` | Every docs example: `if (error) throw error;` ([Querying content](https://docs.emdashcms.com/guides/querying-content/), [Blocks](https://docs.emdashcms.com/guides/blocks/#render-the-composition), [Page layouts](https://docs.emdashcms.com/guides/page-layouts/#wire-up-the-route)) | A database error looks like missing content. The home page falls back to a bare "Home" hero, lists render empty, and a project or update becomes a 404. The route rules cache pages for a day (stale for 7 more), and a publish is the only purge, so a short D1 failure can leave a broken page cached. Throwing renders `/500`, which is not cached (`cache={false}`) |
| D6 | The page context is always `kind: 'custom'`, with no `content` | `src/layouts/BaseLayout.astro:159` | [SEO, Render SEO metadata on a content page](https://docs.emdashcms.com/guides/seo/#render-seo-metadata-on-a-content-page): "pass the entry's collection and database ID as `content`, so `<EmDashHead>` applies the entry's SEO panel values"; marketing and portfolio `Base.astro` pass `content` | The layout calls `getSeoMeta()` itself, so titles and descriptions are right. But `<EmDashHead>`, plugins' SEO contributions and anything else that reads `page.content` don't know which entry the page is. Each SEO fix has to be repeated by hand (findings G4 and P3 came from this) |
| D7 | Slugs come from `Astro.params.slug?.replace(/\/+$/, '')`, not `decodeSlug()` | `projects/[slug].astro:44`, `updates/[...slug].astro:32` | [Querying content](https://docs.emdashcms.com/guides/querying-content/), [Page layouts](https://docs.emdashcms.com/guides/page-layouts/#wire-up-the-route) | A percent-encoded slug is not decoded, so the lookup misses |
| D8 | The seed has no `pages` content | `seed/seed.json` (`content.pages` is empty) | [Schema evolution, Keep the seed file in sync](https://docs.emdashcms.com/deployment/schema-evolution/#keep-the-seed-file-in-sync); `emdash export-seed --with-content` | Each local and preview database has whatever someone typed in. A bug seen on one environment may not reproduce on another, which is a main source of "chasing bugs" |
| D9 | `<ClientRouter />` with EmDash's toolbar and inline editor | `src/layouts/BaseLayout.astro:197` | [Astro, Script behavior with view transitions](https://docs.astro.build/en/guides/view-transitions/#script-behavior-with-view-transitions) | No EmDash template or doc uses `ClientRouter`. The toolbar is an inline script with document-level listeners and no `astro:page-load` handling. Astro may run inline scripts again after a soft navigation and runs bundled module scripts only once. The editor has not been tested across soft navigations on this site: **to verify**. If it misbehaves, turn off soft navigation in edit mode, or entirely while `_edit` is in the URL |
| D10 | `services` and `supports` have `seo` support but no page of their own | `seed/seed.json` | [Collections, SEO](https://docs.emdashcms.com/concepts/collections/#collection-behavior) | Editors get an SEO panel that does nothing. Minor; drop `seo` from those two collections |
| D11 | Hero colour, hero art and the page route are fixed in code per slug (`about.astro`, `accelerator.astro` …) | `src/pages/*.astro`, `PAGE_ROUTES` | [Page layouts](https://docs.emdashcms.com/guides/page-layouts/) (`select` field + one `[slug].astro`) | A decision, not an error: a new page needs code. If editors should create pages, use a `template`/`hero_colour` `select` field and one `[slug].astro` route |

## Recommended content model

The rule that makes visual editing work, taken from the docs and templates above:

> **Anything an editor should change on the page must be a top-level field of the entry the page
> renders, of type `string`, `text`, `image` or `portableText`, shown by an element that spreads
> `{...entry.edit.<field>}`. A `blocks` field arranges sections; the admin edits it.**

Applied to this site:

### `pages`: hero as fields, sections as blocks

| Field | Type | Edited | Notes |
| --- | --- | --- | --- |
| `title` | string | on page (where shown) / admin | admin name; head title fallback |
| `eyebrow` | string | on page | moves out of the `hero` block |
| `heading` | string | on page | the `<h1>`; replaces `hero.heading` |
| `intro` | text | on page | the lede; replaces `hero.intro`; the description fallback |
| `button_label` / `button_url` | string / url | label on page, link in admin | the hero's first button (and the second, if kept) |
| `content` | portableText | on page | optional prose for text-led pages (About, Contact aside), as in the portfolio template |
| `layout` | blocks | admin (click opens it) | `text_section`, `offer_panel`, `project_showcase`, `latest_updates`, `item_list`, `support_list`, `service_list`, `contact_form`. Remove `hero` from `allowedTypes` |

Every page has exactly one hero, at the top, coloured by its route (`sections.ts` already assumes this),
so the hero is part of the page itself, not one of a list of sections. Rendering it from page fields
also simplifies `getPageSections()`: no `find(_type === 'hero')`, and `title`/`description` come
straight from fields.

### Content shown in lists stays in collections

`projects`, `updates`, `services` and `supports` are already collections, which is what makes them
editable even on page-built pages: their list components receive real entries with their own `edit`
proxies. Annotate every field each one shows (title, summary or excerpt, cover, logo, body) on the
card or row, as the blog and portfolio templates do.

Decide for each remaining piece of block content whether editors need it on the page:

- **Offer panels** (the home page's two "doors", with lists and a cost): if editors should edit
  them on the page, make them an `offers` collection with the same fields and an `offer_list` block
  that lists them, as `service_list` lists `services`. Otherwise leave them as blocks, edited in the
  admin.
- **Text sections**: their `body` is rich text inside a block, so the admin edits it. That's fine
  for secondary sections. A page whose main copy is prose should keep that prose in `pages.content`.
- **Section headings and labels** on `project_showcase`, `latest_updates`, `service_list` and
  similar blocks: short, rarely changed, edited in the admin. Leave them in the blocks.

### Component contract

To make annotations the default, not something added component by component:

- A component that renders entry content takes the **entry** (or its `edit` proxy, as the
  portfolio `ProjectCard` does), not loose strings. `PageHero`, `EntryList`, `ProjectCard`,
  `Ledger` rows and the list blocks need an `edit` prop or `*Attrs` props, spread onto the element
  showing each field.
- The page wraps its main element in `{...entry.edit}` (entry-level: status, publish and the admin
  link) and the blocks in `{...entry.edit.layout}`.
- `RichText` renders when `value.length > 0 || getEditMeta(value)`.
- Every query: `if (error) throw error;`. Use `decodeSlug()` on route params.
- `BaseLayout` takes an optional `content: { collection, id, slug }` and passes `kind: 'content'`
  when it is set.

## Guardrails: catch these in review, not in production

1. **Edit-mode check per route.** Under `npm run dev`, sign in with the dev bypass
   (`/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin`; the admin sets the flag the client
   toolbar reads), open each route with `?_edit`, and list the elements
   with `data-emdash-ref`. A small Playwright script (Playwright is already available, as for the
   C11 axe scan) can assert that each route has an entry-level ref and a ref on each field listed
   for that route. A missing annotation then fails review, not an editor's afternoon.
2. **Seeded content.** Put the `pages` entries (and a sample of each collection) in
   `seed/seed.json` with stable `_key`s, check it with `emdash seed --validate`, and refresh it from
   staging with `emdash export-seed --with-content`
   ([Schema evolution](https://docs.emdashcms.com/deployment/schema-evolution/#keep-the-seed-file-in-sync)).
   Every environment then starts from the same content, and the edit-mode check has something to
   check.
3. **Schema changes on the live database, seed kept in step.** "Deploying a changed seed file
   against an existing database does nothing"
   ([Schema evolution](https://docs.emdashcms.com/deployment/schema-evolution/#what-changes-what)).
   Make model changes with `emdash schema` (scriptable, per environment) or in the admin, regenerate
   `emdash-env.d.ts`, export the seed, and commit all three with the code that depends on them.
4. **A template a reviewer can check against.** The portfolio template's `PageView.astro`,
   `pages/work/[slug].astro` and `components/ProjectCard.astro` are the closest official reference for
   this site (top-level page fields plus a `layout` blocks field, with annotated collection cards).

## Order of work

The relaunch database is not production yet, so restructuring `pages` now costs a content
re-entry for about seven pages, not a production migration.

1. **Annotate what already exists (no schema change).** D1, D3, D4: `edit` props through `PageHero`,
   `EntryList`, `ProjectCard`, `Ledger` and the list blocks; `{...page.edit.layout}` around
   `<PageSections>`; entry-level `{...entry.edit}`; `RichText` and `getEditMeta()`. Collection pages
   then become fully editable, and every section opens its page in the admin.
2. **Correctness fixes.** D5 (throw query errors), D6 (`kind: 'content'` with `content`), D7
   (`decodeSlug()`).
3. **Move the hero into `pages` fields.** Add the fields with `emdash schema add-field` on each
   environment, copy each page's hero values into them, render the hero from them, remove `hero`
   from `layout`'s `allowedTypes` (EmDash retires it; existing blocks stay editable but no new
   ones can be added: [Blocks](https://docs.emdashcms.com/guides/blocks/#define-the-block-types)), then delete
   the old hero blocks from each page. Optionally add `pages.content`.
4. **Decide on offer panels** (collection or block).
5. **Guardrails** 1 and 2, then export the seed with content.
6. **Verify D9** (the editor across `ClientRouter` navigations) and settle it.
