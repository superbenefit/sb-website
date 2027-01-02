// The site's live collections: EmDash's content, as
// https://docs.emdashcms.com/existing-project/ sets it up, and the cells from
// the governance server.
import { defineLiveCollection } from 'astro:content';
import { emdashLoader } from 'emdash/runtime';
import { governanceCellSchema, governanceCellsLoader } from './loaders/governance-cells';

export const collections = {
  _emdash: defineLiveCollection({ loader: emdashLoader() }),
  governanceCells: defineLiveCollection({ loader: governanceCellsLoader(), schema: governanceCellSchema }),
};
