// The site's live collections: EmDash's content, as
// https://docs.emdashcms.com/existing-project/ sets it up, the cells from the
// governance server, and the updates from the knowledge server.
import { defineLiveCollection } from 'astro:content';
import { emdashLoader } from 'emdash/runtime';
import { governanceCellSchema, governanceCellsLoader } from './loaders/governance-cells';
import { knowledgeUpdateSchema, knowledgeUpdatesLoader } from './loaders/knowledge-updates';

export const collections = {
  _emdash: defineLiveCollection({ loader: emdashLoader() }),
  governanceCells: defineLiveCollection({ loader: governanceCellsLoader(), schema: governanceCellSchema }),
  knowledgeUpdates: defineLiveCollection({ loader: knowledgeUpdatesLoader(), schema: knowledgeUpdateSchema }),
};
