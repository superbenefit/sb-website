# Edit-mode check

Tests that every CMS value on every route can be reached by EmDash's visual
editor (the toolbar's **Edit** switch): text and images edited in place, rich
text in its inline editor, and fields inside page sections opening the admin at
that field. Background: issue #102.

Local only (it signs in with EmDash's development bypass, which works only under
`astro dev`):

```bash
rm -rf .wrangler/state      # a fresh local database
GOVERNANCE_URL=http://localhost:9 npm run dev   # in its own terminal, without the governance server
npm run edit-mode:fixture   # one entry per route, every text value marked with its field
npm run edit-mode:check     # exits 1 and lists anything the editor cannot reach
```

The check uses `playwright-core` (installed as `@axe-core/playwright`'s peer) and
needs a Chromium build: `npx playwright install chromium`, or point
`CHROMIUM_PATH` at an existing Chromium executable.

How it works: the fixture writes each text value with a marker,
`[[collection/slug:field.path]]`. The check opens each route with `?_edit` and
the `emdash-edit-mode` cookie, and for each marker finds the nearest element
with a field-level `data-emdash-ref`, as the toolbar's click handler does. That
ref must name the same entry and field. A new route, block type or displayed
field needs its fixture value (and, for a route, an entry in `ROUTES`). The fixture's
cells aren't on the governance server, so the check runs without it: the site then
shows the cells EmDash holds.

It also aims a click at the middle of each line box of every element with a
field-level ref (`document.elementFromPoint`, with reduced motion) and requires it to reach that field or one inside it,
not another field or none. And it fetches `/about/` as the public, as an
editor with `?_edit` and Edit mode off, and with Edit mode on: only the public
render has `<ClientRouter />`.
