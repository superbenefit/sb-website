/**
 * SuperBenefit's updates, read on each request from the knowledge server
 * (https://github.com/superbenefit/knowledge-server), as an Astro live loader
 * (https://docs.astro.build/en/reference/content-loader-reference/). An update
 * is an article with a date. The server takes them from the knowledge base and
 * from All In For Sport's Substack, so they are written there, never here.
 *
 * The deployed Worker calls the server through the `KNOWLEDGE` service binding
 * (wrangler.jsonc): a Worker can't reach another Worker on the same zone with a
 * plain fetch
 * (https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/).
 * `astro dev` has no such Worker to bind to, so it reads the public address, or
 * `KNOWLEDGE_URL` when that is set (.env.example).
 *
 * The list has each update's details; a single entry also has its text, which
 * Astro's render() turns into <Content />, with its headings and what else the
 * page needs to know of it (`TextFacts`). Nothing here throws: a server that
 * is down or answers with an error comes back as `{ error }`, and an unknown
 * update as `undefined`, which Astro turns into a LiveEntryNotFoundError.
 */
import { KNOWLEDGE_URL } from 'astro:env/server';
import type { MarkdownHeading } from 'astro';
import type { LiveLoader } from 'astro/loaders';
import { z } from 'astro/zod';
import type { Root as Html } from 'hast';
import { headingRank } from 'hast-util-heading-rank';
import { toString } from 'hast-util-to-string';
import type { Parent, Root } from 'mdast';
import rehypeAutolinkHeadings from 'rehype-autolink-headings';
import rehypeRaw from 'rehype-raw';
import rehypeSlug from 'rehype-slug';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { SKIP, visit } from 'unist-util-visit';

export const knowledgeUpdateSchema = z.object({
  title: z.string(),
  date: z.date(),
  summary: z.string().optional(),
  authors: z.array(z.string()),
  topics: z.array(z.string()),
  /** Slug of the cell it is about. */
  cell: z.string().optional(),
  /** The address of its cover. */
  cover: z.string().optional(),
  /** Where it was first published, when that is another site that SuperBenefit still uses. */
  original: z.string().optional(),
});
export type KnowledgeUpdate = z.infer<typeof knowledgeUpdateSchema>;

/** What the site uses of an article on the server. Its path is its file in the knowledge base, or the address it was synced from. */
interface Article {
  id: string;
  path: string;
  content: string;
  metadata: {
    title: string;
    date?: string;
    description?: string;
    author?: string[];
    tags?: string[];
    group?: string;
    banner?: string;
  };
}

const PUBLIC_URL = 'https://knowledge.superbenefit.org';
/** A service binding ignores the host: only the path reaches the server. */
const BOUND_URL = 'https://knowledge-server';
const GARDEN_URL = 'https://knowledge.superbenefit.org';
/** The files that articles show or link to, in the folder `attachments`. */
const FILES_URL = 'https://knowledge-bucket.superbenefit.org';
/** The most the server gives at a time. */
const PAGE_SIZE = 100;

/** `cloudflare:workers` is imported on use, because `astro sync` loads src/live.config.ts in Node, where it doesn't exist. */
async function request(path: string): Promise<Response> {
  const options = { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) };
  if (import.meta.env.DEV) return fetch(new URL(path, KNOWLEDGE_URL ?? PUBLIC_URL), options);
  const { env } = await import('cloudflare:workers');
  return env.KNOWLEDGE.fetch(new URL(path, BOUND_URL), options);
}

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(`The knowledge server answered ${response.status}.`);
  return response.json();
}

const read = async <T>(path: string) => json<T>(await request(path));

/** Every article on the server. */
async function readArticles(): Promise<Article[]> {
  const readPage = (offset: number) =>
    read<{ data: Article[]; total: number }>(`/api/v1/entries?contentType=article&limit=${PAGE_SIZE}&offset=${offset}`);
  const first = await readPage(0);
  const offsets: number[] = [];
  for (let offset = PAGE_SIZE; offset < first.total; offset += PAGE_SIZE) offsets.push(offset);
  const rest = await Promise.all(offsets.map(readPage));
  return [first, ...rest].flatMap(({ data }) => data);
}

const isUpdate = ({ contentType, date }: { contentType: string; date?: string }) => contentType === 'article' && Boolean(date);

function toEntry({ id, path, metadata }: Article): { id: string; data: KnowledgeUpdate } {
  // A cover is written as an embedded file: ![[attachments/cover.webp]]
  const cover = /^!\[\[(.+)\]\]$/.exec(metadata.banner ?? '')?.[1];
  return {
    id,
    data: {
      title: metadata.title,
      date: new Date(metadata.date!),
      summary: metadata.description,
      authors: metadata.author ?? [],
      topics: metadata.tags ?? [],
      cell: metadata.group,
      cover: cover && new URL(cover, FILES_URL).href,
      original: path.startsWith('https://') ? path : undefined,
    },
  };
}

/** What a file of the knowledge base became on the server. */
interface KnowledgeFile {
  path: string;
  contentType: string;
  id: string;
  date?: string;
}

/** Where a file has its page: an update here, anything else in the Knowledge Garden, which keeps docs/ in its folders. */
function addressOf(file: KnowledgeFile): string {
  const { contentType, id, path } = file;
  if (isUpdate(file)) return `/updates/${id}/`;
  return new URL(path.startsWith('docs/') ? path.replace(/\.md$/, '') : `${contentType}/${id}`, GARDEN_URL).href;
}

interface Files {
  /** The file the text is in. */
  path: string;
  /** The address of each file's page. */
  addresses: Map<string, string>;
}

/**
 * Gives links and images that name a file of the knowledge base, such as
 * `data/concepts/daos.md`, that file's address. As in the Knowledge Garden, a
 * file is named from the knowledge base's root or else from the text's own
 * folder, and a link to one that isn't published becomes plain text.
 */
function linkFiles({ path, addresses }: Files) {
  const addressOfFile = (url: string): string | undefined => {
    for (const base of ['', path]) {
      const { pathname, hash } = new URL(url, new URL(base, 'https://files/'));
      const file = decodeURI(pathname.slice(1));
      const address = file.startsWith('attachments/') ? new URL(pathname, FILES_URL).href : addresses.get(file);
      if (address) return address + hash;
    }
  };
  return (tree: Root) => {
    visit(tree, ['link', 'image', 'definition'], (node, index, parent) => {
      if (!('url' in node) || /^([a-z][a-z\d+.-]*:|\/|#)/i.test(node.url)) return;
      const address = addressOfFile(node.url);
      if (address) {
        node.url = address;
      } else if (node.type === 'link' && parent && index !== undefined) {
        (parent as Parent).children.splice(index, 1, ...node.children);
        return index;
      }
    });
  };
}

/** What the page shows about a text, as `remarkPluginFrontmatter` of Astro's render(). */
export interface TextFacts {
  minutesRead: number;
}

/** Where the steps below leave what they read. */
interface TextFile {
  data: Record<string, unknown>;
}

/** At 200 words a minute. */
const readingTime = (text: string) => Math.ceil(text.split(/\s+/).length / 200);

/** Takes the cover out of the text, since the page shows it above. A post on Substack has it in both places. */
function takeCover({ cover }: { cover?: string }) {
  return (tree: Html) => {
    visit(tree, 'element', (node, index, parent) => {
      if (!parent || index === undefined || node.tagName !== 'p' || node.children.length !== 1) return;
      const [image] = node.children;
      if (image.type === 'element' && image.tagName === 'img' && image.properties.src === cover) {
        parent.children.splice(index, 1);
        return [SKIP, index];
      }
    });
  };
}

/** Reads the headings, in the form that Astro's render() gives them, and the time the text takes to read. */
function readText() {
  return (tree: Html, { data }: TextFile) => {
    const headings: MarkdownHeading[] = [];
    visit(tree, 'element', (node) => {
      const depth = headingRank(node);
      if (depth) headings.push({ depth, slug: String(node.properties.id), text: toString(node) });
    });
    Object.assign(data, { headings, minutesRead: readingTime(toString(tree)) });
  };
}

/**
 * The text as HTML, with unified (https://unifiedjs.com), as the Knowledge
 * Garden does. These are the plugins inside Astro's own Markdown renderer
 * (`@astrojs/markdown-remark`), which can't be used here: it brings a code
 * highlighter for every language, and that adds half again to the Worker's size.
 */
async function renderText(article: Article, cover?: string) {
  const { data: files } = await read<{ data: KnowledgeFile[] }>('/api/v1/files');
  const addresses = new Map(files.map((file) => [file.path, addressOf(file)]));
  const text = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(linkFiles, { path: article.path, addresses })
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(takeCover, { cover })
    .use(rehypeSlug)
    .use(readText)
    .use(rehypeAutolinkHeadings, {
      behavior: 'append',
      properties: { className: ['heading-link'], ariaLabel: 'Link to this section' },
      content: { type: 'text', value: '#' },
    })
    .use(rehypeStringify)
    .process(article.content);
  const { headings, ...frontmatter } = text.data;
  return { html: String(text), metadata: { headings, frontmatter } };
}

const failure = (cause: unknown) => ({ error: new Error('The updates could not be read from the knowledge server.', { cause }) });

export function knowledgeUpdatesLoader(): LiveLoader<KnowledgeUpdate, { id: string }> {
  return {
    name: 'knowledge-updates',
    async loadCollection() {
      try {
        return { entries: (await readArticles()).filter(({ metadata }) => metadata.date).map(toEntry) };
      } catch (cause) {
        return failure(cause);
      }
    },
    async loadEntry({ filter }) {
      try {
        const response = await request(`/api/v1/entries/article/${encodeURIComponent(filter.id)}`);
        if (response.status === 404) return undefined;
        const { data: article } = await json<{ data: Article }>(response);
        if (!article.metadata.date) return undefined;
        const entry = toEntry(article);
        return { ...entry, rendered: await renderText(article, entry.data.cover) };
      } catch (cause) {
        return failure(cause);
      }
    },
  };
}
