/**
 * The site's own sitemap (B6, #33, finding P2), served by
 * src/pages/sitemap.xml.ts and src/pages/sitemap-[collection].xml.ts. A route
 * file at either path replaces EmDash's route for that path
 * (https://docs.emdashcms.com/guides/seo/#robotstxt; emdash 1.5.0
 * src/astro/integration/routes.ts, hasUserDefinedPublicRoute).
 *
 * It lists what EmDash 1.5.0's built-in sitemap lists
 * (src/api/handlers/seo.ts, src/astro/routes/sitemap-[collection].xml.ts;
 * guide: "published, not deleted, have a slug, and are not hidden from
 * search engines", routable collections with SEO), with the site's canonical
 * URLs: a trailing slash, and the `pages` entry `home` at `/` instead of its
 * pattern URL `/home` (a 301 to `/`, src/pages/home.astro). Every other
 * `pages` entry has its page at `/{slug}/` (src/pages/[slug].astro; the entry
 * `updates` heads /updates/), as its URL pattern says.
 *
 * Read through EmDash's public query API only:
 * - getEmDashCollection() gives the published entries (status defaults to
 *   published; deleted entries are never listed), in content ID order like
 *   the built-in's pages (`orderBy: { id: 'asc' }`; stored names,
 *   https://docs.emdashcms.com/guides/querying-content/).
 * - A list entry carries no SEO panel values in 1.5.0 (the loader joins
 *   `_emdash_seo` on the single-entry path only, src/loader.ts), so a child
 *   sitemap reads each entry of its page again with getEmDashEntry() and
 *   getSeoMeta() resolves its no-index choice (`robots`) and SEO image
 *   (`ogImage`), as the SEO guide documents. That is one D1 query per entry,
 *   and D1 allows 1,000 queries per Worker invocation on Workers Paid
 *   (https://developers.cloudflare.com/d1/platform/limits/). So a child
 *   sitemap holds SITEMAP_PAGE_SIZE (500) published entries, read with
 *   `limit` and `offset`, and the index reads no single entries: it pages the
 *   collection list alone (findings.md, P2).
 * - The cells are the ones on the governance server, so a cell with no entry
 *   is listed, without a date, and an entry with no cell is not
 *   (./cells.ts). While the server can't be reached, the sitemap isn't cached.
 * - The updates are the ones on the knowledge server (./updates.ts), without a
 *   date of their last change, which the server doesn't give. While it can't be
 *   reached, the sitemap answers 500 and isn't cached.
 * - The collections and their URLs are the site's routes, below. EmDash's
 *   collection flags (routable, SEO) and URL patterns have no public reader
 *   in 1.5.0, so a collection added in the admin is not listed until it is
 *   added here (findings.md, P2).
 */
import { getEmDashCollection, getEmDashEntry, getSeoMeta, getSiteSettingsWithCacheHint } from 'emdash';
import type { CacheHint } from 'emdash';
import { env } from 'cloudflare:workers';
import { getCells } from './cells';
import { getUpdates } from './updates';

/**
 * The routable collections with SEO (seed/seed.json) and the updates, and each
 * entry's canonical path.
 */
export const SITEMAP_COLLECTIONS = {
  // src/pages/index.astro; /home 301s to / (src/pages/home.astro).
  pages: (slug) => (slug === 'home' ? '/' : `/${encodeURIComponent(slug)}/`),
  cells: (slug) => `/cells/${encodeURIComponent(slug)}/`,
  updates: (slug) => `/updates/${encodeURIComponent(slug)}/`,
} satisfies Record<string, (slug: string) => string | null>;

export type SitemapCollection = keyof typeof SITEMAP_COLLECTIONS;

function isSitemapCollection(name: string): name is SitemapCollection {
  return Object.hasOwn(SITEMAP_COLLECTIONS, name);
}

/**
 * Published entries per child sitemap. EmDash 1.5.0 puts 2,000 listed entries
 * on a page (`SITEMAP_PAGE_SIZE`, api/handlers/seo.ts); this site reads every
 * entry on a page with its own query, so a page must stay under D1's 1,000
 * queries per invocation (above). 500 leaves room for the list and settings
 * queries.
 */
export const SITEMAP_PAGE_SIZE = 500;

/** `{collection}` for page 1, `{collection}-{n}` from 2 up (emdash 1.5.0 src/seo/sitemap-name.ts). */
const SITEMAP_NAME_RE = /^([a-z][a-z0-9_]*)(?:-([2-9]|[1-9]\d{1,5}))?$/;

export function parseSitemapName(name: string): { collection: SitemapCollection; page: number } | null {
  const match = SITEMAP_NAME_RE.exec(name);
  if (!match || !isSitemapCollection(match[1])) return null;
  return { collection: match[1], page: match[2] ? Number(match[2]) : 1 };
}

export function sitemapName(collection: string, page: number): string {
  return page === 1 ? collection : `${collection}-${page}`;
}

/**
 * The site URL, in the order the SEO guide gives for absolute URLs: the Site
 * URL in Settings > General, then `EMDASH_SITE_URL` (this site sets no
 * `siteUrl`, astro.config.mjs), then the request origin. Read from the
 * Worker's env (https://developers.cloudflare.com/workers/runtime-apis/bindings/#importing-env-as-a-global),
 * reduced to its origin as EmDash does (api/public-url.ts, getEnvSiteUrl).
 */
/** `EMDASH_SITE_URL` from the Worker's env, reduced to its origin; undefined when unset or not http(s). */
export function envSiteUrl(): string | undefined {
  try {
    const raw = (env as { EMDASH_SITE_URL?: string }).EMDASH_SITE_URL;
    const parsed = raw ? new URL(raw) : undefined;
    return parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:') ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

export async function sitemapSiteUrl(requestUrl: URL): Promise<{ siteUrl: string; cacheHint: CacheHint }> {
  const { data: settings, cacheHint } = await getSiteSettingsWithCacheHint();
  const siteUrl = (settings.url || envSiteUrl() || requestUrl.origin).replace(/\/$/, '');
  return { siteUrl, cacheHint };
}

export interface SitemapUrl {
  /** Canonical path, ending in `/`. */
  path: string;
  /** When its entry last changed; a cell may have no entry, and an update has none. */
  lastmod?: string;
  /** Absolute SEO image URL, or null. */
  image: string | null;
}

export interface SitemapPage {
  /** 1-based page number. */
  page: number;
  /** Latest `updatedAt` of the page's entries that have a route, if it has entries. */
  lastmod?: string;
}

function lastmodOf(value: unknown): string | undefined {
  return value instanceof Date ? value.toISOString() : undefined;
}

/** The entry's canonical path, or null without a slug or a route. */
function pathOf(collection: SitemapCollection, entry: { data: { slug?: unknown } }): string | null {
  const slug = entry.data.slug;
  if (typeof slug !== 'string' || slug.trim() === '') return null;
  return SITEMAP_COLLECTIONS[collection](slug);
}

/** One address of the site, with the entry behind it. */
interface Listed {
  path: string;
  /** ID of its EmDash entry, if it has one. */
  id?: string;
  lastmod?: string;
}

/**
 * What a collection lists, in content ID order, the cells by name or the
 * updates by date: all of it, or one page. `cacheHint` is false when the result must not be cached.
 * Throws when the query fails.
 */
async function getListed(
  collection: SitemapCollection,
  page?: number,
): Promise<{ listed: (Listed | null)[]; cacheHint: CacheHint | false }> {
  const offset = page ? (page - 1) * SITEMAP_PAGE_SIZE : 0;
  if (collection === 'cells') {
    const { cells, complete, cacheHint } = await getCells();
    return {
      listed: cells.slice(offset, page && offset + SITEMAP_PAGE_SIZE).map(({ slug, entry }) => ({
        path: SITEMAP_COLLECTIONS.cells(slug),
        id: entry?.data.id,
        lastmod: lastmodOf(entry?.data.updatedAt),
      })),
      cacheHint: complete && cacheHint,
    };
  }
  if (collection === 'updates') {
    const { updates, complete } = await getUpdates();
    if (!complete) throw new Error('The updates could not be read.');
    return {
      listed: updates.slice(offset, page && offset + SITEMAP_PAGE_SIZE).map(({ slug }) => ({ path: SITEMAP_COLLECTIONS.updates(slug) })),
      cacheHint: {},
    };
  }
  const { entries, cacheHint, error } = await getEmDashCollection(collection, {
    orderBy: { id: 'asc' },
    ...(page && { limit: SITEMAP_PAGE_SIZE, offset }),
  });
  if (error) throw error;
  return {
    listed: entries.map((entry) => {
      const path = pathOf(collection, entry);
      return path ? { path, id: entry.data.id, lastmod: lastmodOf(entry.data.updatedAt) } : null;
    }),
    cacheHint: cacheHint ?? {},
  };
}

/**
 * The child sitemaps of one collection for the index, from the collection
 * list alone (one query, no single-entry reads): page n holds the published
 * entries n*500-499 to n*500, and is listed when one of them has a route. The
 * entries' SEO panel is not read here, so an entry hidden from search engines
 * still counts towards its page's `lastmod`, and a page whose routed entries
 * are all hidden is listed and answers 404 (findings.md, P2).
 */
export async function getSitemapPages(
  collection: SitemapCollection,
): Promise<{ pages: SitemapPage[]; cacheHint: CacheHint | false }> {
  const { listed, cacheHint } = await getListed(collection);
  const pages: SitemapPage[] = [];
  for (let start = 0, page = 1; start < listed.length; start += SITEMAP_PAGE_SIZE, page++) {
    const routed = listed.slice(start, start + SITEMAP_PAGE_SIZE).filter((item) => item !== null);
    if (routed.length === 0) continue;
    const lastmod = routed.flatMap((item) => item.lastmod ?? []).sort().at(-1);
    pages.push({ page, lastmod });
  }
  return { pages, cacheHint };
}

/**
 * The listed entries on one page of a collection (at most SITEMAP_PAGE_SIZE
 * single-entry reads), with the cache hint of the list query. Throws when a
 * query fails, so the route answers 500 rather than a sitemap with entries
 * missing.
 */
export async function getSitemapUrls(
  collection: SitemapCollection,
  page: number,
  siteUrl: string,
): Promise<{ urls: SitemapUrl[]; cacheHint: CacheHint | false }> {
  const { listed, cacheHint } = await getListed(collection, page);
  const checked = await Promise.all(
    listed.map(async (item): Promise<SitemapUrl | null> => {
      if (!item) return null;
      if (!item.id) return { path: item.path, image: null };
      const { entry, error } = await getEmDashEntry(collection, item.id);
      if (error) throw error;
      if (!entry) return null;
      const meta = getSeoMeta(entry, { siteUrl });
      return meta.robots ? null : { path: item.path, lastmod: lastmodOf(entry.data.updatedAt), image: meta.ogImage };
    }),
  );
  return { urls: checked.filter((url) => url !== null), cacheHint };
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** The built-in's headers (emdash 1.5.0 astro/routes/sitemap*.xml.ts). */
export function xmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers:
      status === 200
        ? { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }
        : { 'Content-Type': 'application/xml' },
  });
}
