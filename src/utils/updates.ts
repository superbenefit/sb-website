/**
 * Reading `updates` entries for the updates index, the update page and lists
 * of updates elsewhere, with EmDash's query helpers (emdash 1.5.0,
 * src/query.ts; https://docs.emdashcms.com/guides/querying-content/).
 *
 * Every function returns the cache hints of what it read, for the caller to
 * pass to Astro.cache.set() (https://docs.emdashcms.com/deployment/route-caching/).
 */
import { getEmDashCollection, getEmDashReferences } from 'emdash';
import type { CacheHint, ContentBylineCredit, ContentEntry, InferCollectionData } from 'emdash';
import type { EntryItem } from '../components/EntryList.astro';

/** Updates per index page: the six entries, two rows of three, the mockup shows. */
export const UPDATES_PER_PAGE = 6;

type UpdateData = ContentEntry<InferCollectionData<'updates'>>;
type CellData = InferCollectionData<'cells'>;

/** "November 22, 2026": the mockups' date form ("Month 00, 2026"). */
export function formatUpdateDate(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** The credited bylines' names, "Ada", "Ada and Ben", "Ada, Ben, and Cy"; null when there are none. */
export function bylineNames(credits: ContentBylineCredit[] | undefined): string | null {
  const names = (credits ?? []).map((credit) => credit.byline.displayName).filter(Boolean);
  if (names.length === 0) return null;
  return new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(names);
}

/**
 * The cell an update links to, or null. The reference value is not part
 * of `data`; for a single entry it comes from getEmDashEntry's `references`,
 * for an entry in a list from getEmDashReferences (one query per entry: 1.5.0
 * offers `references` on getEmDashEntry only).
 */
export async function getUpdateCell(
  updateId: string,
): Promise<{ cell: ContentEntry<CellData> | null; cacheHint: CacheHint }> {
  const { entries, cacheHint, error } = await getEmDashReferences<CellData>('updates', updateId, 'cell', {
    limit: 1,
  });
  if (error) throw error;
  return { cell: entries[0] ?? null, cacheHint: cacheHint ?? {} };
}

/**
 * Which cell each update links to, read from the cells' side: every
 * cell's `updates` reference field lists the updates that link to it
 * (https://docs.emdashcms.com/guides/relations/#see-what-links-to-an-entry).
 * One query for the cells, then one per cell, however many updates
 * there are.
 */
export async function getUpdateCells(): Promise<{
  byUpdate: Map<string, ContentEntry<CellData>>;
  cacheHints: CacheHint[];
}> {
  const { entries: cells, cacheHint, error } = await getEmDashCollection('cells');
  if (error) throw error;
  const cacheHints: CacheHint[] = [cacheHint];
  const byUpdate = new Map<string, ContentEntry<CellData>>();
  await Promise.all(
    cells.map(async (cell) => {
      let cursor: string | undefined;
      do {
        const page = await getEmDashReferences('cells', cell.data.id, 'updates', { limit: 100, cursor });
        if (page.error) throw page.error;
        if (page.cacheHint) cacheHints.push(page.cacheHint);
        for (const update of page.entries) byUpdate.set(update.id, cell as ContentEntry<CellData>);
        cursor = page.nextCursor;
      } while (cursor);
    }),
  );
  return { byUpdate, cacheHints };
}

export function cellHref(cell: ContentEntry<CellData>): string {
  return `/cells/${cell.data.slug ?? cell.id}/`;
}

export function updateHref(update: UpdateData): string {
  return `/updates/${update.data.slug ?? update.id}/`;
}

/** What the updates index can be narrowed and ordered by (the query string of /updates/). */
export interface UpdatesQuery {
  /** Words to find in a title or excerpt. */
  q: string;
  /** Slug of the cell to show updates for; empty for all. */
  cell: string;
  /** Slug of the category to show updates in; empty for all. */
  category: string;
  /** Slug of the tag to show updates with; empty for all. Set by the tag links on an update. */
  tag: string;
  sort: 'newest' | 'oldest';
}

/** Reads `q`, `cell`, `category`, `tag` and `sort` from a URL's query string; anything else is ignored. */
export function readUpdatesQuery(url: URL): UpdatesQuery {
  return {
    q: (url.searchParams.get('q') ?? '').trim().slice(0, 100),
    cell: (url.searchParams.get('cell') ?? '').trim().slice(0, 100),
    category: (url.searchParams.get('category') ?? '').trim().slice(0, 100),
    tag: (url.searchParams.get('tag') ?? '').trim().slice(0, 100),
    sort: url.searchParams.get('sort') === 'oldest' ? 'oldest' : 'newest',
  };
}

/** The query string for a set of choices, without the defaults: "" or "?q=…&cell=…&sort=oldest". */
export function updatesQueryString(query: UpdatesQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.cell) params.set('cell', query.cell);
  if (query.category) params.set('category', query.category);
  if (query.tag) params.set('tag', query.tag);
  if (query.sort === 'oldest') params.set('sort', 'oldest');
  const text = params.toString();
  return text ? `?${text}` : '';
}

/**
 * One page of the updates index.
 *
 * EmDash 1.5.0 offers cursor and offset pagination with `hasMore`, and no
 * total count ("Cursor pagination does not calculate a total page count",
 * querying-content guide). The mockup's pager reads "Page 1 of 3", so the
 * index reads every published update in one query, ordered by
 * `published_at` (`orderBy`, querying-content guide), and slices the page
 * from it.
 *
 * Search and the cell filter work on that same list: `q` keeps the
 * updates whose title or excerpt holds every word (the body is not
 * searched: EmDash's full-text search needs the collection's `search`
 * support, which the content model does not turn on); `cell` keeps the
 * updates that link to that cell, and the filter offers only cells
 * that have updates (getUpdateCells, one query per cell). `category`
 * and `tag` keep the updates that carry that term.
 */
export async function getUpdatesPage(
  page: number,
  query: UpdatesQuery = { q: '', cell: '', category: '', tag: '', sort: 'newest' },
): Promise<{
  items: EntryItem[];
  page: number;
  totalPages: number;
  /** Updates that match the search and filter. */
  total: number;
  /** Cells to offer in the filter: those that at least one update links to. */
  cells: { slug: string; title: string }[];
  /** Categories to offer in the filter: those that at least one update is in. */
  categories: { slug: string; label: string }[];
  /** The tag the list is narrowed to, when `query.tag` names one in use. */
  tag: { slug: string; label: string } | null;
  cacheHints: CacheHint[];
}> {
  const { entries: all, cacheHint, error } = await getEmDashCollection('updates', {
    orderBy: { published_at: query.sort === 'oldest' ? 'asc' : 'desc' },
  });
  if (error) throw error;
  const hints: CacheHint[] = [cacheHint];

  const words = query.q.toLowerCase().split(/\s+/).filter(Boolean);
  let entries = words.length
    ? all.filter((entry) => {
        const text = `${entry.data.title ?? ''} ${entry.data.excerpt ?? ''}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
    : all;

  // Each cell lists the updates that link to it (its `updates` reference
  // field, the other end of the update's `cell` field), so the links are
  // read once per cell instead of once per update.
  const linked = await getUpdateCells();
  hints.push(...linked.cacheHints);
  const withUpdates = new Map<string, string>();
  for (const entry of all) {
    const cell = linked.byUpdate.get(entry.id);
    if (cell?.data.slug) withUpdates.set(cell.data.slug, cell.data.title);
  }

  // Categories and tags come with each entry (`data.terms`,
  // https://docs.emdashcms.com/guides/taxonomies/#display-an-entrys-terms).
  const inUse = new Map<string, string>();
  let tag: { slug: string; label: string } | null = null;
  for (const entry of all) {
    for (const term of entry.data.terms?.category ?? []) inUse.set(term.slug, term.label);
    if (query.tag && !tag) tag = (entry.data.terms?.tag ?? []).find((term) => term.slug === query.tag) ?? null;
  }

  if (query.cell) {
    entries = entries.filter((entry) => linked.byUpdate.get(entry.id)?.data.slug === query.cell);
  }
  if (query.category) {
    entries = entries.filter((entry) => (entry.data.terms?.category ?? []).some((term) => term.slug === query.category));
  }
  if (query.tag) {
    entries = entries.filter((entry) => (entry.data.terms?.tag ?? []).some((term) => term.slug === query.tag));
  }

  const totalPages = Math.max(1, Math.ceil(entries.length / UPDATES_PER_PAGE));
  const pageEntries = entries.slice((page - 1) * UPDATES_PER_PAGE, page * UPDATES_PER_PAGE);

  const items = pageEntries.map((entry): EntryItem => {
    const cell = linked.byUpdate.get(entry.id) ?? null;
    const [category] = entry.data.terms?.category ?? [];
    return {
      href: updateHref(entry),
      title: entry.data.title,
      date: entry.data.publishedAt,
      excerpt: entry.data.excerpt,
      cover: entry.data.cover,
      edit: entry.edit,
      cell: cell ? { title: cell.data.title, href: cellHref(cell), edit: cell.edit } : null,
      category: category ? { label: category.label, href: `/updates/?category=${encodeURIComponent(category.slug)}` } : null,
    };
  });

  return {
    items,
    page,
    totalPages,
    total: entries.length,
    cells: [...withUpdates]
      .map(([slug, title]) => ({ slug, title }))
      .sort((a, b) => a.title.localeCompare(b.title)),
    categories: [...inUse].map(([slug, label]) => ({ slug, label })).sort((a, b) => a.label.localeCompare(b.label)),
    tag,
    cacheHints: hints,
  };
}
