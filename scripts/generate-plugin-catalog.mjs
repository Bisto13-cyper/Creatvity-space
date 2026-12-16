#!/usr/bin/env node
/**
 * Generate catalog/registry.json — the bundled plugin catalog.
 *
 * Single source of truth is EXAMPLE_PLUGINS in src/core/plugins.ts. This
 * script bundles that module with esbuild (already present as a Vite
 * dependency), imports the examples, and emits a `ves-plugin-registry`
 * document with each manifest embedded plus its canonical-JSON sha256
 * (see docs/PLUGIN-MARKETPLACE.md for the checksum contract).
 *
 * Usage:
 *   node scripts/generate-plugin-catalog.mjs           # write the catalog
 *   node scripts/generate-plugin-catalog.mjs --check   # fail if stale
 *
 * Re-run after editing EXAMPLE_PLUGINS; --check belongs in CI/review.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = join(repoRoot, 'catalog', 'registry.json');

/** Catalog-only metadata per example id (tags/icon are not in manifests). */
const CATALOG_META = {
  'pyramid-builder': { icon: '🔺', tags: ['diagrams', 'pyramid', 'builder'] },
  'sticky-note-pro': { icon: '🟨', tags: ['notes', 'object-types', 'productivity'] },
  'project-stats': { icon: '📊', tags: ['stats', 'analysis', 'productivity'] },
  'mind-map-builder': { icon: '🧠', tags: ['diagrams', 'mind-map', 'brainstorming'] },
  'color-palette': { icon: '🎨', tags: ['design', 'color', 'object-types'] },
  'task-board': { icon: '🗂️', tags: ['productivity', 'tasks', 'object-types'] },
  'idea-dice': { icon: '🎲', tags: ['creativity', 'prompts', 'random'] },
};

/** Canonical JSON: sorted keys recursively, arrays preserved, no spaces. */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const parts = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value);
}

function manifestSha256(manifest) {
  return createHash('sha256').update(canonicalJson(manifest), 'utf8').digest('hex');
}

async function loadExamplePlugins() {
  let build;
  try {
    ({ build } = await import('esbuild'));
  } catch {
    throw new Error(
      'esbuild not found in node_modules (it ships with Vite). Run `npm install` first.',
    );
  }
  const result = await build({
    stdin: {
      contents: "export { EXAMPLE_PLUGINS } from './src/core/plugins.ts';",
      resolveDir: repoRoot,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node18',
    write: false,
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  const mod = await import(
    `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`
  );
  if (!Array.isArray(mod.EXAMPLE_PLUGINS) || mod.EXAMPLE_PLUGINS.length === 0) {
    throw new Error('EXAMPLE_PLUGINS not found (or empty) in src/core/plugins.ts.');
  }
  return mod.EXAMPLE_PLUGINS;
}

function buildRegistry(examples) {
  const plugins = examples.map((manifest) => {
    const meta = CATALOG_META[manifest.id];
    if (!meta) {
      console.error(
        `warning: no catalog tags/icon for "${manifest.id}" in CATALOG_META; using defaults.`,
      );
    }
    const entry = {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
    };
    if (manifest.author) entry.author = manifest.author;
    entry.description = manifest.description;
    entry.permissions = [...manifest.permissions];
    entry.tags = meta ? [...meta.tags] : [];
    entry.icon = meta ? meta.icon : '🧩';
    entry.sha256 = manifestSha256(manifest);
    entry.manifest = manifest;
    return entry;
  });
  return {
    kind: 'ves-plugin-registry',
    version: 1,
    name: 'Visual Explanation Studio — Bundled Catalog',
    description:
      'Example plugins bundled with Visual Explanation Studio. ' +
      'Each entry embeds its manifest; sha256 is the canonical-JSON checksum.',
    plugins,
  };
}

async function main() {
  const check = process.argv.includes('--check');
  const registry = buildRegistry(await loadExamplePlugins());
  const text = `${JSON.stringify(registry, null, 2)}\n`;
  if (check) {
    let existing = null;
    try {
      existing = await readFile(outPath, 'utf8');
    } catch {
      /* missing counts as stale */
    }
    if (existing !== text) {
      console.error(
        'catalog/registry.json is stale. Regenerate with: ' +
          'node scripts/generate-plugin-catalog.mjs',
      );
      process.exit(1);
    }
    console.log(`catalog/registry.json is up to date (${registry.plugins.length} plugins).`);
    return;
  }
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, text, 'utf8');
  console.log(
    `Wrote catalog/registry.json (${registry.plugins.length} plugins): ` +
      registry.plugins.map((p) => `${p.id}@${p.version}`).join(', '),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
