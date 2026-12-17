#!/usr/bin/env node
/**
 * Generate repo-root AGENTS.md — the downloadable guide external AIs use to
 * build studio projects blind (Dommand scripts / MCP).
 *
 * Single source of truth is buildAgentsMd() in src/core/agentsMd.ts (which
 * embeds the grammar + examples from src/core/dommand.ts). This script
 * bundles that module with esbuild (already present as a Vite dependency)
 * and writes its output. The in-app "Download AGENTS.md for AI" produces
 * the identical text.
 *
 * Usage:
 *   node scripts/generate-agents-md.mjs           # write AGENTS.md
 *   node scripts/generate-agents-md.mjs --check   # fail if stale
 *
 * Note: AGENT.md (singular) is the internal contributor guide; AGENTS.md
 * (plural) is this external-AI document. Do not hand-edit AGENTS.md.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = join(repoRoot, 'AGENTS.md');

async function loadBuilder() {
  let build;
  try {
    ({ build } = await import('esbuild'));
  } catch {
    throw new Error('esbuild not found in node_modules (it ships with Vite). Run `npm install` first.');
  }
  const result = await build({
    entryPoints: [join(repoRoot, 'src/core/agentsMd.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  return mod.buildAgentsMd;
}

const buildAgentsMd = await loadBuilder();
const text = buildAgentsMd();

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = await readFile(outPath, 'utf8');
  } catch {
    /* missing counts as stale */
  }
  if (current !== text) {
    console.error('AGENTS.md is stale. Run: node scripts/generate-agents-md.mjs');
    process.exit(1);
  }
  console.log('AGENTS.md is up to date.');
} else {
  await writeFile(outPath, text);
  console.log(`Wrote AGENTS.md (${text.length} chars).`);
}
