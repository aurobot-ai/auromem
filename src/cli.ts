#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { openMemory, readConfig } from './config.js';
import { buildServer } from './mcp/server.js';
import { migrate } from './store/migrate.js';

const HELP = `auromem <command>
  serve          MCP server over stdio (default)
  migrate        create or update the schema
  consolidate S  distill pending notes of scope S
  embed          embed memories and laws that have no vector yet
  forget         close memories whose salience faded
Config: AUROMEM_DATABASE_URL, AUROMEM_TENANT, AUROMEM_USER, AUROMEM_GRANTS, AUROMEM_EMBED_*, AUROMEM_LLM_* (see README).`;

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

async function main() {
  const [cmd = 'serve', arg] = process.argv.slice(2);
  if (cmd === '--help' || cmd === 'help') return console.log(HELP);
  const cfg = readConfig();
  const { pool, mem } = await openMemory(cfg);
  const once = async (fn: () => Promise<unknown>) => {
    try {
      console.log(JSON.stringify(await fn(), null, 1));
    } finally {
      await pool.end();
    }
  };
  switch (cmd) {
    case 'migrate':
      return once(async () => (await migrate(pool, { dim: cfg.dim, tsConfig: cfg.tsConfig }), { migrated: true }));
    case 'consolidate':
      if (!arg) throw new Error('usage: auromem consolidate <scope>');
      return once(() => mem.consolidate(cfg.caller, arg));
    case 'embed':
      return once(() => mem.embedPending());
    case 'forget':
      return once(() => mem.forgetExpired(cfg.caller));
    case 'serve': {
      const server = buildServer(mem, cfg.caller, version);
      await server.connect(new StdioServerTransport());
      return;
    }
    default:
      console.error(HELP);
      process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
