/**
 * SuperBenefit's cells, read on each request from the governance server
 * (https://github.com/superbenefit/governance-server), as an Astro live loader
 * (https://docs.astro.build/en/reference/content-loader-reference/). The
 * server reads them from the cell files in the governance repository, so a
 * cell's name, description, logo and website are changed there, never here.
 *
 * The deployed Worker calls the server through the `GOVERNANCE` service
 * binding (wrangler.jsonc): a Worker can't reach another Worker on the same
 * zone with a plain fetch
 * (https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/).
 * `astro dev` has no such Worker to bind to, so it reads the public address,
 * or `GOVERNANCE_URL` when that is set (.env.example).
 *
 * Nothing here throws: a server that is down or answers with an error comes
 * back as `{ error }`, and an unknown cell as `undefined`, which Astro turns
 * into a LiveEntryNotFoundError.
 */
import { GOVERNANCE_URL } from 'astro:env/server';
import type { LiveLoader } from 'astro/loaders';
import { z } from 'astro/zod';

/** What the site uses of a cell in the server's `/api/v1/cells` document; `avatar` is the address of its logo. */
export const governanceCellSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string().optional(),
  avatar: z.string().optional(),
  website: z.string().optional(),
});
export type GovernanceCell = z.infer<typeof governanceCellSchema>;

const PUBLIC_URL = 'https://governance.superbenefit.org';
/** A service binding ignores the host: only the path reaches the server. */
const BOUND_URL = 'https://governance-server';

/** `cloudflare:workers` is imported on use, because `astro sync` loads src/live.config.ts in Node, where it doesn't exist. */
async function request(path: string): Promise<Response> {
  const options = { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) };
  if (import.meta.env.DEV) return fetch(new URL(path, GOVERNANCE_URL ?? PUBLIC_URL), options);
  const { env } = await import('cloudflare:workers');
  return env.GOVERNANCE.fetch(new URL(path, BOUND_URL), options);
}

/**
 * The cells that have a file (`state` is `set-up`). The server also lists
 * accounts it found on Ethereum that have none, known only by their address.
 */
async function readCells(): Promise<GovernanceCell[]> {
  const response = await request('/api/v1/cells');
  if (!response.ok) throw new Error(`The governance server answered ${response.status}.`);
  const { cells } = (await response.json()) as { cells: (GovernanceCell & { state: string })[] };
  return cells.filter((cell) => cell.state === 'set-up');
}

const failure = (cause: unknown) => ({ error: new Error('The cells could not be read from the governance server.', { cause }) });

export function governanceCellsLoader(): LiveLoader<GovernanceCell, { id: string }> {
  return {
    name: 'governance-cells',
    async loadCollection() {
      try {
        return { entries: (await readCells()).map((cell) => ({ id: cell.slug, data: cell })) };
      } catch (cause) {
        return failure(cause);
      }
    },
    async loadEntry({ filter }) {
      try {
        const cell = (await readCells()).find(({ slug }) => slug === filter.id);
        return cell && { id: cell.slug, data: cell };
      } catch (cause) {
        return failure(cause);
      }
    },
  };
}
