/**
 * The updates, from the knowledge server (src/loaders/knowledge-updates.ts),
 * for the updates index and for lists of updates elsewhere.
 *
 * When the server can't be reached there is nothing to stand in for it:
 * `complete` is false, and the page leaves its updates out and isn't cached, so
 * the next visit tries again.
 */
import { getLiveCollection } from 'astro:content';
import type { EntryItem } from '../components/EntryList.astro';
import type { KnowledgeUpdate } from '../loaders/knowledge-updates';
import type { Cell, Cells } from './cells';

/** Updates per index page: the six entries, two rows of three, the mockup shows. */
export const UPDATES_PER_PAGE = 6;

export interface Update extends KnowledgeUpdate {
  slug: string;
}

export interface Updates {
  /** Newest first. */
  updates: Update[];
  /** False when the knowledge server couldn't be reached. */
  complete: boolean;
}

export async function getUpdates(): Promise<Updates> {
  const { entries = [], error } = await getLiveCollection('knowledgeUpdates');
  if (error) console.error('[updates]', error);
  return {
    updates: entries.map(({ id, data }) => ({ slug: id, ...data })).sort((a, b) => b.date.getTime() - a.date.getTime()),
    complete: !error,
  };
}

/** "November 22, 2026": the mockups' date form ("Month 00, 2026"). */
export function formatUpdateDate(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** The authors' names: "Ada", "Ada and Ben", "Ada, Ben, and Cy"; null when there are none. */
export function authorNames(names: string[]): string | null {
  return names.length > 0 ? new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(names) : null;
}

/** The updates published before and after this one. */
export function neighbours(updates: Update[], slug: string): { previous?: Update; next?: Update } {
  const index = updates.findIndex((update) => update.slug === slug);
  return index < 0 ? {} : { previous: updates[index + 1], next: updates[index - 1] };
}

/** Other updates, those with the most topics in common and the same cell first, and then the newest. */
export function relatedUpdates(updates: Update[], to: Pick<Update, 'topics' | 'cell'>): Update[] {
  const inCommon = ({ topics, cell }: Update) =>
    topics.filter((topic) => to.topics.includes(topic)).length + (cell && cell === to.cell ? 1 : 0);
  return updates.toSorted((a, b) => inCommon(b) - inCommon(a) || b.date.getTime() - a.date.getTime());
}

export function topicHref(topic: string): string {
  return `/updates/?topic=${encodeURIComponent(topic)}`;
}

/** An update as an entry of a list, with its cell when that is among `cells`. */
export function toEntryItem(update: Update, cells: Cell[] = []): EntryItem {
  return {
    href: `/updates/${update.slug}/`,
    title: update.title,
    date: update.date,
    excerpt: update.summary,
    cover: update.cover,
    cell: cells.find(({ slug }) => slug === update.cell),
  };
}

/** What the updates index can be narrowed and ordered by (the query string of /updates/). */
export interface UpdatesQuery {
  /** Words to find in a title or summary. */
  q: string;
  /** Slug of the cell to show updates for; empty for all. */
  cell: string;
  /** The topic to show updates on; empty for all. */
  topic: string;
  sort: 'newest' | 'oldest';
}

/** Reads `q`, `cell`, `topic` and `sort` from a URL's query string; anything else is ignored. */
export function readUpdatesQuery(url: URL): UpdatesQuery {
  const read = (name: string) => (url.searchParams.get(name) ?? '').trim().slice(0, 100);
  return { q: read('q'), cell: read('cell'), topic: read('topic'), sort: read('sort') === 'oldest' ? 'oldest' : 'newest' };
}

/** The query string for a set of choices, without the defaults: "" or "?q=…&cell=…&sort=oldest". */
export function updatesQueryString(query: UpdatesQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.cell) params.set('cell', query.cell);
  if (query.topic) params.set('topic', query.topic);
  if (query.sort === 'oldest') params.set('sort', 'oldest');
  const text = params.toString();
  return text ? `?${text}` : '';
}

export interface UpdatesPage {
  items: EntryItem[];
  page: number;
  totalPages: number;
  /** Updates that match the search and filters. */
  total: number;
  /** Cells to offer in the filter: those with an update, by name. */
  cells: Cell[];
  /** Topics to offer in the filter: those with an update, in order. */
  topics: string[];
}

/**
 * One page of the updates index: the updates that hold every word of `q` in
 * their title or summary and match the chosen cell and topic.
 */
export function getUpdatesPage({ updates }: Updates, { cells }: Cells, query: UpdatesQuery, page: number): UpdatesPage {
  const words = query.q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = updates.filter(({ title, summary, cell, topics }) => {
    const text = `${title} ${summary ?? ''}`.toLowerCase();
    return (
      words.every((word) => text.includes(word)) &&
      (!query.cell || cell === query.cell) &&
      (!query.topic || topics.includes(query.topic))
    );
  });
  if (query.sort === 'oldest') found.reverse();
  return {
    items: found.slice((page - 1) * UPDATES_PER_PAGE, page * UPDATES_PER_PAGE).map((update) => toEntryItem(update, cells)),
    page,
    totalPages: Math.max(1, Math.ceil(found.length / UPDATES_PER_PAGE)),
    total: found.length,
    cells: cells.filter(({ slug }) => updates.some(({ cell }) => cell === slug)),
    topics: [...new Set(updates.flatMap(({ topics }) => topics))].sort(),
  };
}
