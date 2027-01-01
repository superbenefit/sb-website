/**
 * The real site for the tests: built from this repo, with a throwaway
 * database. Content goes in through EmDash's local sign-in, which only
 * `astro dev` offers, and the checks then run on the built site, because
 * redirects and caching work differently under `astro dev`.
 *
 * Nothing leaves this machine: bindings are local, so EMAIL writes messages to
 * a file, and Turnstile and the governance server are stand-ins.
 */
import cloudflare from '@astrojs/cloudflare';
import { build, dev, preview } from 'astro';
import type { AstroInlineConfig } from 'astro';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseConfigFileTextToJson } from 'typescript';
import { connect } from '../scripts/lib/emdash-api.mjs';

export type Call = Awaited<ReturnType<typeof connect>>;

/** The token that the Turnstile stand-in accepts. */
export const HUMAN = 'human';

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** What the governance server answers: its cells, or an error while it is `down`. */
export const governance: { down: boolean; cells: { slug: string; state: string; name: string; description?: string; website?: string }[] } = { down: false, cells: [] };

export async function startSite(fill: (call: Call) => Promise<void>) {
  const work = await mkdtemp(join(tmpdir(), 'sb-website-test-'));
  const turnstile = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    response.end(JSON.stringify({ success: new URLSearchParams(body).get('response') === HUMAN }));
  });
  const turnstileOrigin = `http://127.0.0.1:${await listen(turnstile)}`;

  const governanceServer = createServer((_request, response) => {
    response.statusCode = governance.down ? 503 : 200;
    response.end(JSON.stringify({ cells: governance.cells }));
  });
  const governanceOrigin = `http://127.0.0.1:${await listen(governanceServer)}`;

  // The repo's Wrangler config, with test values for the secrets.
  const root = fileURLToPath(new URL('..', import.meta.url));
  const { config: wrangler } = parseConfigFileTextToJson('wrangler.jsonc', await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
  wrangler.main = join(root, wrangler.main);
  Object.assign(wrangler.vars, { CONTACT_EMAIL: 'contact@superbenefit.org', TURNSTILE_SECRET_KEY: 'test' });
  await writeFile(join(work, 'wrangler.json'), JSON.stringify(wrangler));

  const config: AstroInlineConfig = {
    logLevel: 'error',
    outDir: join(work, 'dist'),
    server: { host: '127.0.0.1', port: 0 },
    adapter: cloudflare({ configPath: join(work, 'wrangler.json'), persistState: { path: join(work, 'state') }, remoteBindings: false }),
    vite: {
      plugins: [
        {
          name: 'turnstile-stand-in',
          enforce: 'pre',
          transform: (code, id) =>
            id.includes('src/actions/contact.ts') ? code.replace('https://challenges.cloudflare.com', turnstileOrigin) : undefined,
        },
        {
          name: 'governance-stand-in',
          enforce: 'pre',
          transform: (code, id) =>
            id.includes('src/loaders/governance-cells.ts')
              ? code.replace('env.GOVERNANCE.fetch', 'fetch').replace(/https:\/\/governance(-server|\.superbenefit\.org)'/g, `${governanceOrigin}'`)
              : undefined,
        },
      ],
    },
  };

  const editor = await dev(config);
  try {
    await fill(await connect(`http://127.0.0.1:${editor.address.port}`));
  } finally {
    await editor.stop();
  }
  await build(config);
  // preview() doesn't say which port it got for port 0, so it is given a free one.
  const port = await freePort();
  const start = () => preview({ ...config, server: { host: '127.0.0.1', port } });
  let site = await start();
  return {
    origin: `http://127.0.0.1:${port}`,
    /** Restarts the site with no database to read. */
    async loseDatabase() {
      await site.stop();
      const built = join(work, 'dist/server/wrangler.json');
      await writeFile(built, JSON.stringify({ ...JSON.parse(await readFile(built, 'utf8')), d1_databases: [] }));
      site = await start();
    },
    async stop() {
      await site.stop();
      turnstile.close();
      governanceServer.close();
      await rm(work, { recursive: true, force: true });
    },
  };
}
