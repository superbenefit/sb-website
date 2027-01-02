/**
 * The cells: what the governance server says of each one, with its EmDash
 * entry (cover, story, updates), matched by slug.
 *
 * The governance server decides which cells there are. A cell with no entry
 * still shows, without a cover or story, and an entry no cell matches does
 * not. When the server can't be reached, the published entries stand in with
 * the name typed there, and `complete` is false: the page then leaves out what
 * only the server knows and isn't cached, so the next visit tries again.
 */
import { getLiveCollection } from 'astro:content';
import { getEmDashCollection } from 'emdash';
import type { CacheHint, EditProxy, InferCollectionData } from 'emdash';
import type { GovernanceCell } from '../loaders/governance-cells';

/** A cell's EmDash entry; its `edit` proxy marks it for visual editing (src/utils/edit.ts). */
export interface CellEntry {
  id: string;
  data: InferCollectionData<'cells'>;
  edit?: EditProxy;
}

export interface Cell {
  slug: string;
  name: string;
  href: string;
  description?: string;
  /** The address of its logo. */
  logo?: string;
  website?: string;
  /** Its members on the governance site. */
  members?: string;
  entry: CellEntry | null;
}

export interface Cells {
  /** In order of name. */
  cells: Cell[];
  /** False when the governance server couldn't be reached. */
  complete: boolean;
  cacheHint: CacheHint;
}

/** One cell, from the governance server and from EmDash; at least one is there. */
export function toCell(governance: GovernanceCell, entry: CellEntry | null): Cell;
export function toCell(governance: GovernanceCell | null, entry: CellEntry): Cell;
export function toCell(governance: GovernanceCell | null, entry: CellEntry | null): Cell {
  const slug = governance?.slug ?? entry!.data.slug ?? entry!.id;
  return {
    slug,
    name: governance?.name ?? entry!.data.title,
    href: `/cells/${slug}/`,
    description: governance?.description,
    logo: governance?.avatar,
    website: governance?.website,
    members: governance ? `https://governance.superbenefit.org/members/cells/#${slug}` : undefined,
    entry,
  };
}

export async function getCells(): Promise<Cells> {
  const [governance, { entries, cacheHint, error }] = await Promise.all([
    getLiveCollection('governanceCells'),
    getEmDashCollection('cells'),
  ]);
  if (error) throw error;
  if (governance.error) console.error('[cells]', governance.error);
  const bySlug = new Map(entries.map((entry) => [entry.data.slug, entry]));
  const cells = governance.entries
    ? governance.entries.map(({ data }) => toCell(data, bySlug.get(data.slug) ?? null))
    : entries.map((entry) => toCell(null, entry));
  return {
    cells: cells.sort((a, b) => a.name.localeCompare(b.name)),
    complete: !governance.error,
    cacheHint,
  };
}
