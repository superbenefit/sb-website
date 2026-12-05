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
 * place. A page not yet moved by scripts/migrate/hero-to-page-fields.mjs
 * still has a `hero` block in its sections; until then that block is its
 * hero. With no heading the hero shows the page's name.
 *
 * Colours stay in the templates. A section's own colour comes from its type
 * (and, for a text section, its Background setting); a hero takes the colour
 * its route gives it.
 */
import { getEmDashEntry } from 'emdash';
import type { CacheHint, ContentEntry, EditProxy } from 'emdash';
import { blockRefs, fieldRef } from './edit';
import type { EditAttrs } from './edit';
import type { Page, PageLayoutBlock, PageLayoutHeroBlock, PageLayoutOfferPanelBlock } from '../../emdash-env';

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
  /** Show the wordmark beside the hero text (About). */
  heroArt: boolean;
  /** Offer panels that follow this one directly; they render side by side. */
  group?: PageLayoutOfferPanelBlock[];
  /**
   * The page entry's visual editing proxy, for the section's field refs
   * (`src/utils/edit.ts`, `blockRefs`). <Blocks> passes a block component only
   * its value, index and key (https://docs.emdashcms.com/guides/blocks/#create-the-astro-components),
   * so it travels with the section's place. Absent with no page entry.
   */
  edit?: EditProxy;
}

/** A section: any block but a hero, which is the page's own fields (see above). */
export type SectionBlock = Exclude<PageLayoutBlock, { _type: 'hero' }>;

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

export type Hero = { [K in HeroField]?: string | null } & {
  heading: string;
  /** A field's visual editing ref (src/utils/edit.ts); with no field, the ref for the hero as a whole. */
  ref: (field?: HeroField) => EditAttrs;
  place: Place;
};

export interface PageSections {
  entry: ContentEntry<Page> | null;
  cacheHint: CacheHint | undefined;
  hero: Hero;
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
      return block.background === 'Charcoal' ? 'charcoal' : 'cream';
    case 'offer_panel':
      return 'doors';
    case 'project_showcase':
      return 'charcoal';
    default:
      return 'cream';
  }
}

/** Places the sections that follow the hero, whose place is `hero`. */
export function placeSections(
  layout: readonly SectionBlock[],
  options: { hero: HeroVariant; heroArt?: boolean; edit?: EditProxy },
  hero: Place,
): Pick<PageSections, 'sections' | 'lastTone' | 'lastBands'> {
  const sections: Placed[] = [];
  let before: Tone | null = hero.tone;
  let bands = darkHero(hero.tone);
  for (const block of layout) {
    const last = sections.at(-1);
    if (block._type === 'offer_panel' && last?._type === 'offer_panel') {
      last.__place.group!.push(block);
      continue;
    }
    const tone = toneOf(block);
    if (last) last.__place.after = tone;
    else hero.after = tone;
    const place: Place = { before, bands, tone, after: null, hero: options.hero, heroArt: options.heroArt ?? false, edit: options.edit };
    if (block._type === 'offer_panel') place.group = [];
    sections.push({ ...block, __place: place });
    before = tone;
    bands = false;
  }
  // After the panels the page continues from their lower edge, which no
  // closing band meets in the design; treat it as cream.
  return { sections, lastTone: before === null || before === 'doors' ? 'cream' : before, lastBands: bands };
}

/** A dark hero ends in the colour bands. */
function darkHero(tone: Tone): boolean {
  return tone === 'black' || tone === 'charcoal';
}

/** Reads a `pages` entry and places its hero and sections. `fallback` is the title of a page with no entry. */
export async function getPageSections(
  slug: string,
  options: { hero: HeroVariant; heroArt?: boolean; fallback: string },
): Promise<PageSections> {
  const { entry, cacheHint, error } = await getEmDashEntry('pages', slug);
  if (error) throw error;
  const data = entry?.data;
  const edit = entry?.edit;
  const blocks = Array.isArray(data?.layout) ? data.layout : [];
  const isHero = (block: PageLayoutBlock): block is PageLayoutHeroBlock => block._type === 'hero';
  const legacy = blocks.find(isHero);
  const name = data?.title || options.fallback;

  const tone = heroTone(options.hero);
  const place: Place = { before: null, bands: false, tone, after: null, hero: options.hero, heroArt: options.heroArt ?? false, edit };
  let hero: Hero;
  if (legacy) {
    // Not moved yet: the hero section, edited in the admin. It wins over the
    // fields while it exists: a database set up before the move may hold old,
    // unrelated values in fields of the same names (staging's `eyebrow` and
    // `intro`), which the migration overwrites when it removes the section.
    const ref = blockRefs(edit, 'layout', legacy._key);
    hero = { ...legacy, heading: legacy.heading || name, ref: (field) => ref(...(field ? [field] : [])), place };
  } else if (data) {
    // The page's own fields, edited in place; an empty heading shows the page name.
    hero = {
      ...Object.fromEntries(HERO_FIELDS.map((field) => [field, data[field]])),
      heading: data.heading || name,
      ref: (field) => (field === 'heading' && !data.heading ? fieldRef(edit, 'title') : field ? fieldRef(edit, field) : {}),
      place,
    };
  } else {
    // No entry: the fallback name, with nothing to edit.
    hero = { heading: name, ref: () => ({}), place };
  }

  // A `hero` block is retired once the page is moved; it is never a section.
  const placed = placeSections(blocks.filter((block): block is SectionBlock => !isHero(block)), { ...options, edit }, place);
  return {
    entry: entry ?? null,
    cacheHint,
    hero,
    ...placed,
    title: hero.heading,
    description: hero.intro || '',
  };
}
