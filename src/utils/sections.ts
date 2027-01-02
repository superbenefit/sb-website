/**
 * A `pages` entry: its hero, from the page's own fields, then its sections,
 * the `layout` blocks field (https://docs.emdashcms.com/guides/blocks/). An
 * editor adds, fills and reorders the sections in the admin; this module
 * reads a page and works out what the hero and each section need to know
 * about their place on the page: the colour above (for the wave divider) and
 * the page's hero colour.
 *
 * The hero is fields of the page, not a section (issue #102): EmDash's visual
 * editor saves only top-level fields from the page, so these are edited in
 * place. With no heading the hero shows the page's name.
 *
 * Colours stay in the templates. The hero's colour is the page's "Hero
 * colour" field, one of a fixed list (issue #104, the select field of
 * https://docs.emdashcms.com/guides/page-layouts/); the home page has its own
 * hero. A section's own colour comes from its type (and, for a text section,
 * its Background setting).
 *
 * The cells and updates are read here, not in the sections that show them: a
 * section renders after the response headers are sent, too late to keep a page
 * out of the cache when the governance or knowledge server can't be reached
 * (`cache`). Without the updates, the page leaves their section out.
 */
import { getEmDashEntry } from 'emdash';
import type { CacheHint, ContentEntry, EditProxy } from 'emdash';
import { getCells } from './cells';
import type { Cells } from './cells';
import { fieldRef } from './edit';
import type { EditAttrs } from './edit';
import { getUpdates } from './updates';
import type { Update } from './updates';
import type { Page, PageLayoutBlock } from '../../emdash-env';

export type HeroVariant = 'home' | 'black' | 'charcoal' | 'gold' | 'green' | 'orange' | 'red';
export type Tone = 'black' | 'charcoal' | 'cream' | 'gold' | 'green' | 'orange' | 'red' | 'doors';

export interface Place {
  /** Colour of the section above, or null for the first section. */
  before: Tone | null;
  /** True when the hero above is dark, which ends in the colour bands. */
  bands: boolean;
  tone: Tone;
  /** Colour of the section below, or null for the last section. */
  after: Tone | null;
  hero: HeroVariant;
  /** Show the wordmark beside the hero text (the page's "Show the SuperBenefit logo" box). */
  heroArt: boolean;
  /**
   * Blocks of the same type that follow this one directly, for the types that
   * render together (GROUPED): offer panels side by side, services in one list.
   */
  group?: SectionBlock[];
  /**
   * The page entry's visual editing proxy, for the section's field refs
   * (`src/utils/edit.ts`, `blockRefs`). <Blocks> passes a block component only
   * its value, index and key (https://docs.emdashcms.com/guides/blocks/#create-the-astro-components),
   * so it travels with the section's place. Absent with no page entry.
   */
  edit?: EditProxy;
  /** The cells, for the sections that show them. */
  cells?: Cells;
  /** The updates, newest first, for the sections that show them. */
  updates?: Update[];
}

/** A section: one block of the page's Sections field. */
export type SectionBlock = PageLayoutBlock;

/** Block types whose consecutive blocks render as one section (Place.group). */
const GROUPED = new Set<SectionBlock['_type']>(['offer_panel', 'service']);

/** Block types that show the cells (Place.cells). */
const WITH_CELLS = new Set<SectionBlock['_type']>(['cell_showcase', 'cell_list', 'latest_updates']);

/** The "Hero colour" field's options (seed/seed.json) and the hero each gives. */
const HERO_COLOURS: Record<NonNullable<Page['hero_colour']>, Exclude<HeroVariant, 'home'>> = {
  Black: 'black',
  Charcoal: 'charcoal',
  Green: 'green',
  Orange: 'orange',
  Red: 'red',
  Gold: 'gold',
};

export type Placed<T extends SectionBlock = SectionBlock> = T & { __place: Place };

/** The hero's fields: the `pages` fields of the same names (seed/seed.json). */
export const HERO_FIELDS = [
  'eyebrow',
  'heading',
  'intro',
  'button_label',
  'button_url',
  'second_button_label',
  'second_button_url',
] as const;
export type HeroField = (typeof HERO_FIELDS)[number];

/** The band at the end of the page: the `pages` fields of the same names (seed/seed.json). */
const CLOSING_FIELDS = ['closing_heading', 'closing_text', 'closing_button_label', 'closing_button_url'] as const;
type ClosingField = (typeof CLOSING_FIELDS)[number];

export type Closing = Pick<Page, ClosingField> & {
  /** A field's visual editing ref (src/utils/edit.ts). */
  ref: (field: ClosingField) => EditAttrs;
};

export type Hero = { [K in HeroField]?: string | null } & {
  heading: string;
  /** A field's visual editing ref (src/utils/edit.ts); with no field, the ref for the hero as a whole. */
  ref: (field?: HeroField) => EditAttrs;
  place: Place;
};

export interface PageSections {
  entry: ContentEntry<Page> | null;
  cacheHints: CacheHint[];
  /** False when the cells or updates couldn't be read: the page must not be stored. */
  cache: boolean;
  hero: Hero;
  closing?: Closing;
  /** The sections after the hero. */
  sections: Placed[];
  /** Head title: the hero heading, else the page name, else the fallback. */
  title: string;
  description: string;
  /** Colour of the last section, for what follows it. */
  lastTone: Exclude<Tone, 'doors'>;
  /** True when the last section is a dark hero. */
  lastBands: boolean;
}

function heroTone(hero: HeroVariant): Tone {
  return hero === 'home' ? 'black' : hero;
}

function toneOf(block: SectionBlock): Tone {
  switch (block._type) {
    case 'text_section':
    case 'grouped_text':
      return block.background === 'Charcoal' ? 'charcoal' : 'cream';
    case 'offer_panel':
      return 'doors';
    case 'cell_showcase':
      return 'charcoal';
    default:
      return 'cream';
  }
}

/** Places the sections that follow the hero, whose place is `hero`. */
export function placeSections(
  layout: readonly SectionBlock[],
  options: { hero: HeroVariant; heroArt: boolean; edit?: EditProxy; cells?: Cells; updates?: Update[] },
  hero: Place,
): Pick<PageSections, 'sections' | 'lastTone' | 'lastBands'> {
  const sections: Placed[] = [];
  let before: Tone | null = hero.tone;
  let bands = darkHero(hero.tone);
  for (const block of layout) {
    const last = sections.at(-1);
    if (GROUPED.has(block._type) && last?._type === block._type) {
      last.__place.group!.push(block);
      continue;
    }
    const tone = toneOf(block);
    if (last) last.__place.after = tone;
    else hero.after = tone;
    const place: Place = { before, bands, tone, after: null, hero: options.hero, heroArt: options.heroArt, edit: options.edit, cells: options.cells, updates: options.updates };
    if (GROUPED.has(block._type)) place.group = [];
    sections.push({ ...block, __place: place });
    before = tone;
    bands = false;
  }
  // After the panels the page continues from their lower edge, which is cream.
  return { sections, lastTone: before === null || before === 'doors' ? 'cream' : before, lastBands: bands };
}

/** A dark hero ends in the colour bands. */
function darkHero(tone: Tone): boolean {
  return tone === 'black' || tone === 'charcoal';
}

/**
 * Reads a `pages` entry and places its hero and sections. `fallback` is the
 * title of a page with no entry; `home` gives the home page its own hero.
 */
export async function getPageSections(slug: string, options: { fallback: string; home?: boolean }): Promise<PageSections> {
  const { entry, cacheHint, error } = await getEmDashEntry('pages', slug);
  if (error) throw error;
  const data = entry?.data;
  const edit = entry?.edit;
  const name = data?.title || options.fallback;
  const variant: HeroVariant = options.home ? 'home' : HERO_COLOURS[data?.hero_colour ?? 'Black'] ?? 'black';
  const heroArt = !options.home && data?.hero_logo === true;

  const place: Place = { before: null, bands: false, tone: heroTone(variant), after: null, hero: variant, heroArt, edit };
  // The page's own fields, edited in place; an empty heading shows the page
  // name. With no entry, the fallback name, with nothing to edit.
  const hero: Hero = data
    ? {
        ...Object.fromEntries(HERO_FIELDS.map((field) => [field, data[field]])),
        heading: data.heading || name,
        ref: (field) => (field === 'heading' && !data.heading ? fieldRef(edit, 'title') : field ? fieldRef(edit, field) : {}),
        place,
      }
    : { heading: name, ref: () => ({}), place };

  const layout = Array.isArray(data?.layout) ? data.layout : [];
  const [cells, updates] = await Promise.all([
    layout.some((block) => WITH_CELLS.has(block._type)) ? getCells() : undefined,
    layout.some((block) => block._type === 'latest_updates') ? getUpdates() : undefined,
  ]);
  const blocks = updates?.complete === false ? layout.filter((block) => block._type !== 'latest_updates') : layout;
  const placed = placeSections(blocks, { hero: variant, heroArt, edit, cells, updates: updates?.updates }, place);
  return {
    entry: entry ?? null,
    cacheHints: [cacheHint, cells?.cacheHint].filter((hint): hint is CacheHint => hint !== undefined),
    cache: (cells?.complete ?? true) && (updates?.complete ?? true),
    hero,
    closing: data?.closing_heading ? { ...Object.fromEntries(CLOSING_FIELDS.map((field) => [field, data[field]])), ref: (field) => fieldRef(edit, field) } : undefined,
    ...placed,
    title: hero.heading,
    description: hero.intro || '',
  };
}

