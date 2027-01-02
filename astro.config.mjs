import { defineConfig, envField, fontProviders } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import { cacheCloudflare } from '@astrojs/cloudflare/cache';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import emdash from 'emdash/astro';
import { access, d1, r2 } from '@emdash-cms/cloudflare';

// EmDash on Cloudflare, as https://docs.emdashcms.com/deployment/cloudflare/
// describes. No `siteUrl` here: production sets EMDASH_SITE_URL in
// wrangler.jsonc `vars`, because a `siteUrl` is built into every preview.
// No `sandboxRunner`: the site uses no marketplace, registry or sandboxed
// plugins.
// Sign-in is Cloudflare Access with GitHub, as
// https://docs.emdashcms.com/guides/authentication/#cloudflare-access
// describes. The AUD tag is the Worker secret CF_ACCESS_AUDIENCE (production
// and Previews Base), never a value in this repo. `npm run dev` has no Access
// JWT, and EmDash 1.5.0 offers no passkey while access() is configured: local
// sign-in uses /_emdash/api/auth/dev-bypass (docs/relaunch/architecture.md,
// Auth).
//
// Route caching, as https://docs.emdashcms.com/deployment/route-caching/
// describes (architecture.md, Caching): cacheCloudflare() stores responses in
// the Workers Cache; the adapter then writes "cache": { "enabled": true } into
// the generated dist/server/wrangler.json, which `wrangler preview` also uses
// for Previews. One rule per public route, tagged with the collections it
// renders (architecture.md, Rendering per route), so EmDash's purge on
// publish matches it. The layout adds the settings, menu and closing-band
// hints. Those hints carry tags but no lifetime, so a BaseLayout page whose
// route has no rule here is still served `Cloudflare-CDN-Cache-Control:
// public` (no max-age): Cloudflare then caches it for its heuristic TTL, and a
// publish in its collection does not purge it. Every new public route adds
// its rule in the same change (findings.md, K2). /404 and /500 stay uncached
// because they pass cache={false} to the layout; responses with no hints at
// all (/_emdash/*, /robots.txt) get no-store from the adapter. `astro dev`
// never caches.
//
// An hour, because every one of these routes can show the cells or the updates,
// and EmDash purges nothing when a cell changes on the governance server or an
// update on the knowledge server (src/loaders/).
const HOUR = 3_600;
const DAY = 86_400;
const rule = (tags) => ({ maxAge: HOUR, swr: DAY, tags });

export default defineConfig({
  site: 'https://superbenefit.org',
  output: 'server',
  // 'ignore' (Astro's default): EmDash admin URLs have no trailing slash. https://docs.astro.build/en/reference/configuration-reference/#trailingslash
  trailingSlash: 'ignore',
  cache: { provider: cacheCloudflare() },
  // Resized CMS images. EmDash serves a media file through Astro's image
  // service only when its origin is in `image.remotePatterns`, and it adds the
  // site's own origin there only when the site URL is known while `astro
  // build` runs (https://docs.emdashcms.com/reference/configuration/: "If
  // EMDASH_SITE_URL or SITE_URL is set only in the runtime environment ...
  // locally stored media is served unoptimized"). Here the URL is a runtime
  // var (wrangler.jsonc), and each preview has its own host, so the two
  // origins are listed here, scoped to EmDash's media route as EmDash scopes
  // its own pattern (emdash 1.5.0 src/astro/integration/index.ts,
  // buildImageRemotePatterns). Astro merges these with EmDash's
  // (https://docs.astro.build/en/reference/configuration-reference/#imageremotepatterns).
  // The bytes are read from R2 by EmDash's image endpoint, not fetched over
  // HTTP, so this works behind Access. The third is where the knowledge server
  // keeps the covers of updates; those are fetched and resized.
  image: {
    remotePatterns: [
      { protocol: 'https', hostname: 'superbenefit.org', pathname: '/_emdash/api/media/file/**' },
      { protocol: 'https', hostname: '**.superbenefit.dev', pathname: '/_emdash/api/media/file/**' },
      { protocol: 'https', hostname: 'knowledge-bucket.superbenefit.org', pathname: '/attachments/**' },
    ],
  },
  // Old URLs, as Astro's configured redirects
  // (https://docs.astro.build/en/guides/routing/#configured-redirects): the
  // accelerator page is the cells page, and projects are cells (issue #104).
  // They are in the build, not the database, so they work on any database with
  // no data step. The build writes them, in both slash forms, into
  // dist/client/_redirects (@astrojs/cloudflare/dist/index.js,
  // @astrojs/underscore-redirects), which Workers static assets answer before
  // the Worker runs (https://developers.cloudflare.com/workers/static-assets/redirects/),
  // so they come before any page, a `pages` entry of the same slug included.
  // `astro dev` answers them in Astro's handler instead, which uses `status`
  // only when the destination is a route's own path, so there a GET gets 301
  // and other methods 308 (astro/dist/core/redirects/render.js).
  redirects: {
    '/accelerator': { status: 301, destination: '/cells/' },
    '/projects': { status: 301, destination: '/cells/' },
    '/support': { status: 301, destination: '/cells/' },
    '/supports': { status: 301, destination: '/cells/' },
    // Updates whose address on staging was made from their full title.
    '/updates/daos-aren-t-things-they-are-flows': { status: 301, destination: '/updates/daos-arent-things-they-are-flows/' },
    '/updates/how-web3-could-disrupt-existing-institutions-and-bring-about-societal-transformation': { status: 301, destination: '/updates/how-web3-could-disrupt-existing-institutions/' },
    '/updates/governance-for-better-futures-insights-from-conversation-1-meta-governance': { status: 301, destination: '/updates/governance-for-better-futures-meta-governance/' },
    '/updates/governance-for-better-futures-insights-from-conversation-2-dao-2-dao-co-operation': { status: 301, destination: '/updates/governance-for-better-futures-dao-2-dao-co-operation/' },
    '/updates/governance-for-better-futures-insights-from-conversation-3-new-and-old': { status: 301, destination: '/updates/governance-for-better-futures-new-and-old/' },
    '/updates/going-daonwind-daos-are-like-starling-murmurations': { status: 301, destination: '/updates/daos-are-like-starling-murmurations/' },
    '/updates/going-daonwind-daos-are-like-planetary-systems': { status: 301, destination: '/updates/daos-are-like-planetary-systems/' },
    '/updates/going-daonwind-daos-are-like-water': { status: 301, destination: '/updates/daos-are-like-water/' },
    '/updates/the-messy-middle-exploring-the-intersections-of-systems-transformation-and-web3': { status: 301, destination: '/updates/the-messy-middle/' },
    '/updates/slow-study-storytelling-stories-we-are-transformed-by-what-we-seek-to-transform': { status: 301, destination: '/updates/slow-study-storytelling-stories/' },
    '/updates/the-reimagining-power-project-rpp-a-progress-update': { status: 301, destination: '/updates/rpp-progress-update/' },
    // The addresses the site before the relaunch gave search engines.
    '/sitemap-index.xml': { status: 301, destination: '/sitemap.xml' },
    '/sitemap-0.xml': { status: 301, destination: '/sitemap.xml' },
  },
  // Patterns match the request path, with or without the trailing slash
  // (trailingSlash 'ignore'). /home has no rule: it is a 301 to / that
  // calls Astro.cache.set(false). The `redirects` above have none either: they
  // are answered before any page renders.
  // These tags are the baseline for each route's usual sections. A page
  // section that reads a collection also passes its cache hint to
  // Astro.cache.set() (src/components/blocks/), so a section an editor adds to
  // any page still purges that page on publish.
  routeRules: {
    '/': rule(['pages', 'cells']),
    // Every other `pages` entry (src/pages/[slug].astro): About, Cells,
    // Services, Contact and any page an editor adds.
    '/[slug]': rule(['pages', 'cells']),
    '/cells/[slug]': rule(['cells']),
    // The index shows the `updates` pages entry and each update's cell;
    // an update shows its cell.
    '/updates': rule(['pages', 'cells']),
    '/updates/page/[page]': rule(['pages', 'cells']),
    '/updates/[...slug]': rule(['cells']),
    // The site's own sitemap routes (src/pages/sitemap*.xml.ts), which list
    // the routable collections with SEO (src/utils/sitemap.ts).
    '/sitemap.xml': rule(['pages', 'cells']),
    '/sitemap-[collection].xml': rule(['pages', 'cells']),
  },
  // Where `astro dev` reads the cells and the updates from, for a local
  // governance or knowledge server. Unset, it reads the public ones. The
  // deployed Worker uses service bindings instead (src/loaders/).
  env: {
    schema: {
      GOVERNANCE_URL: envField.string({ context: 'server', access: 'public', optional: true, url: true }),
      KNOWLEDGE_URL: envField.string({ context: 'server', access: 'public', optional: true, url: true }),
    },
  },
  integrations: [
    react(), // Required: the admin UI is a React app
    emdash({
      database: d1({ binding: 'DB' }),
      storage: r2({ binding: 'MEDIA' }),
      auth: access({
        teamDomain: 'superbenefit.cloudflareaccess.com',
        audienceEnvVar: 'CF_ACCESS_AUDIENCE',
        // Contributor (drafts only) for every member the Access policy lets
        // in; Editor for the "Knowledge Stewardship" GitHub team; Admin for
        // "Web Admins". Keys are compared, exactly and case-sensitively, with
        // the group names Access returns; the first matching group wins.
        // EmDash 1.5.0 reads the identity's `groups`; GitHub sign-in returns
        // teams under `teams`, so the mapping matches nothing yet and an
        // Admin sets these roles under Users (architecture.md, Auth; R1).
        defaultRole: 20,
        roleMapping: { 'Web Admins': 50, 'Knowledge Stewardship': 40 },
      }),
      // Recommended for cached sites: public HTML is the same for everyone;
      // editors get an Edit pill that opens a fresh, uncached ?_edit render.
      // https://docs.emdashcms.com/deployment/route-caching/#editors-and-cached-pages
      toolbar: 'client',
    }),
  ],
  build: {
    // Inline all component CSS into the HTML response. Total CSS is ~10 KB
    // (well under the 4 KB default auto-inlining threshold exceeded by
    // BaseLayout.css), so eliminating the render-blocking round-trip is
    // the largest single FCP win available. See:
    // https://docs.astro.build/en/reference/configuration-reference/#buildinlinestylesheets
    inlineStylesheets: 'always',
  },
  adapter: cloudflare(),
  prefetch: { prefetchAll: false, defaultStrategy: 'hover' },
  vite: { plugins: [tailwindcss()] },
  fonts: [
    { provider: fontProviders.google(), name: 'Playfair Display', cssVariable: '--font-playfair', weights: ['400 900'], styles: ['normal', 'italic'], display: 'swap', fallbacks: ['Georgia', 'Times New Roman', 'serif'] },
    { provider: fontProviders.google(), name: 'Inter', cssVariable: '--font-inter', weights: ['100 900'], styles: ['normal'], display: 'swap', fallbacks: ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'] },
  ],
});
