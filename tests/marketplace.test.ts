/**
 * Node tests for plugin marketplace groundwork.
 * Run: npx esbuild tests/marketplace.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/marketplace.test.mjs
 *      node --test /tmp/marketplace.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  EXAMPLE_PLUGINS,
  parseInstalledPlugins,
  type InstalledPlugin,
  type PluginManifest,
} from '../src/core/plugins';
import {
  bundledCatalog,
  canonicalJson,
  compareSemver,
  fetchPluginPackage,
  fetchRegistry,
  filterRegistryEntries,
  isSafeRegistryUrl,
  manifestSha256,
  mergeInstalledPlugins,
  parsePluginTombstones,
  parseSavedRegistries,
  permissionDiff,
  registryEntryForManifest,
  sha256Hex,
  validateRegistry,
  verifyEntryChecksum,
  type RegistryEntry,
} from '../src/core/marketplace';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

test('canonicalJson sorts keys recursively, preserves arrays', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: true } }), '{"a":{"c":true,"d":[3,{"y":2,"z":1}]},"b":1}');
  assert.equal(canonicalJson([{ b: 1, a: 2 }, null, 'x']), '[{"a":2,"b":1},null,"x"]');
  assert.equal(canonicalJson({ a: undefined, b: 1 }), '{"b":1}');
  assert.equal(canonicalJson('héllo'), '"héllo"');
});

test('sha256Hex matches known vectors and node:crypto (incl. unicode, long)', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (const s of ['héllo 🧩', 'x'.repeat(100_000), canonicalJson(EXAMPLE_PLUGINS[0])]) {
    assert.equal(sha256Hex(s), createHash('sha256').update(s, 'utf8').digest('hex'));
  }
});

test('compareSemver: core, prerelease, build metadata, invalid fallback', () => {
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.2.0', '1.10.0'), -1);
  assert.equal(compareSemver('2.0.0', '1.9.9'), 1);
  assert.equal(compareSemver('1.0.0-alpha', '1.0.0'), -1);
  assert.equal(compareSemver('1.0.0-alpha', '1.0.0-alpha.1'), -1);
  assert.equal(compareSemver('1.0.0-alpha.1', '1.0.0-alpha.beta'), -1);
  assert.equal(compareSemver('1.0.0-rc.2', '1.0.0-rc.10'), -1);
  assert.equal(compareSemver('1.0.0+build5', '1.0.0'), 0);
  assert.equal(compareSemver('banana', 'apple'), 1);
});

test('permissionDiff reports added/removed/unchanged in canonical order', () => {
  const diff = permissionDiff(['objects:read', 'log'], ['log', 'storage', 'objects:write']);
  assert.deepEqual(diff.added, ['objects:write', 'storage']);
  assert.deepEqual(diff.removed, ['objects:read']);
  assert.deepEqual(diff.unchanged, ['log']);
  assert.deepEqual(permissionDiff([], []), { added: [], removed: [], unchanged: [] });
});

test('isSafeRegistryUrl: https or localhost http only, no credentials', () => {
  assert.equal(isSafeRegistryUrl('https://example.com/registry.json'), true);
  assert.equal(isSafeRegistryUrl('http://localhost:8000/registry.json'), true);
  assert.equal(isSafeRegistryUrl('http://127.0.0.1:9000/pkg.json'), true);
  assert.equal(isSafeRegistryUrl('http://example.com/registry.json'), false);
  assert.equal(isSafeRegistryUrl('http://localhost.evil.com/'), false);
  assert.equal(isSafeRegistryUrl('https://user:pass@example.com/'), false);
  assert.equal(isSafeRegistryUrl('javascript:alert(1)'), false);
  assert.equal(isSafeRegistryUrl('data:application/json,{}'), false);
  assert.equal(isSafeRegistryUrl('not a url'), false);
  assert.equal(isSafeRegistryUrl(42), false);
});

test('bundled catalog: 7 examples, validates, checksums verify, tags/icons', async () => {
  const catalog = bundledCatalog();
  assert.equal(catalog.plugins.length, 7);
  assert.deepEqual(
    catalog.plugins.map((e) => e.id).sort(),
    EXAMPLE_PLUGINS.map((m) => m.id).sort(),
  );
  const { registry, errors } = validateRegistry(clone(catalog));
  assert.deepEqual(errors, []);
  assert.ok(registry);
  for (const entry of registry.plugins) {
    assert.ok(entry.manifest, entry.id);
    assert.ok(entry.tags.length >= 2, entry.id);
    assert.ok(entry.icon, entry.id);
    assert.equal(entry.sha256, manifestSha256(entry.manifest));
    assert.equal(await verifyEntryChecksum(entry, entry.manifest), true);
    assert.equal(await verifyEntryChecksum(entry, { ...entry.manifest, entry: 'evil()' }), false);
  }
});

test('validateRegistry rejects tampered checksum and lying metadata', () => {
  const catalog = clone(bundledCatalog());
  catalog.plugins[0].manifest!.entry += '\n// tampered';
  const tampered = validateRegistry(catalog);
  assert.equal(tampered.registry, undefined);
  assert.ok(tampered.errors.some((e) => e.includes('checksum mismatch')), tampered.errors.join());

  const lying = clone(bundledCatalog());
  lying.plugins[0].permissions = ['log']; // manifest asks for more
  const lyingResult = validateRegistry(lying);
  assert.equal(lyingResult.registry, undefined);
  assert.ok(lyingResult.errors.some((e) => e.includes('permissions do not match')));

  const wrongVersion = clone(bundledCatalog());
  wrongVersion.plugins[0].version = '9.9.9';
  assert.ok(validateRegistry(wrongVersion).errors.some((e) => e.includes('does not match manifest version')));
});

test('validateRegistry rejects bad urls, duplicate ids, caps, bad sha, missing package', () => {
  const base = () => clone(bundledCatalog());

  const http = base();
  http.plugins[0].homepage = 'http://example.com/plugin';
  assert.ok(validateRegistry(http).errors.some((e) => e.includes('homepage')));

  const dup = base();
  dup.plugins.push(clone(dup.plugins[0]));
  assert.ok(validateRegistry(dup).errors.some((e) => e.includes('Duplicate plugin id')));

  const manyTags = base();
  manyTags.plugins[0].tags = Array.from({ length: 11 }, (_, i) => `tag${i}`);
  assert.ok(validateRegistry(manyTags).errors.some((e) => e.includes('tags')));

  const badSha = base();
  badSha.plugins[0].sha256 = 'xyz';
  assert.ok(validateRegistry(badSha).errors.some((e) => e.includes('sha256')));

  const noPackage = base();
  delete noPackage.plugins[0].manifest;
  assert.ok(validateRegistry(noPackage).errors.some((e) => e.includes('downloadUrl')));

  const tooMany = base();
  tooMany.plugins = Array.from({ length: 201 }, (_, i) => ({
    ...clone(tooMany.plugins[0]),
    id: `plugin-${i}`,
    manifest: undefined,
    downloadUrl: `https://example.com/p${i}.json`,
  }));
  assert.ok(validateRegistry(tooMany).errors.some((e) => e.includes('limit is 200')));

  assert.ok(validateRegistry({ kind: 'nope', version: 1, name: 'x', plugins: [] }).errors.length > 0);
  assert.ok(validateRegistry(null).errors.length > 0);
  assert.ok(validateRegistry({ ...base(), version: 2 }).errors.some((e) => e.includes('"version"')));
});

test('validateRegistry accepts a downloadUrl-only entry', () => {
  const manifest = EXAMPLE_PLUGINS[0];
  const entry = registryEntryForManifest(manifest, {
    downloadUrl: 'https://example.com/pyramid.vesplugin.json',
  });
  assert.equal(entry.manifest, undefined);
  const { registry, errors } = validateRegistry({
    kind: 'ves-plugin-registry',
    version: 1,
    name: 'Remote',
    plugins: [entry],
  });
  assert.deepEqual(errors, []);
  assert.equal(registry?.plugins[0].downloadUrl, 'https://example.com/pyramid.vesplugin.json');
});

test('registryEntryForManifest round-trips through validateRegistry', () => {
  const manifest: PluginManifest = {
    kind: 'ves-plugin',
    manifestVersion: 1,
    id: 'my-tool',
    name: 'My Tool',
    version: '0.2.0',
    description: 'Does a thing.',
    permissions: ['log'],
    entry: 'plugin.log("hi");',
  };
  const entry = registryEntryForManifest(manifest, { tags: ['a', 'b', 'a'] });
  assert.deepEqual(entry.tags, ['a', 'b']);
  const { errors } = validateRegistry({
    kind: 'ves-plugin-registry',
    version: 1,
    name: 'Mine',
    plugins: [entry],
  });
  assert.deepEqual(errors, []);
});

const fakeResponse = (body: string, init: { status?: number; url?: string } = {}) =>
  ({
    ok: (init.status ?? 200) < 400,
    status: init.status ?? 200,
    url: init.url ?? '',
    headers: { get: () => null },
    text: async () => body,
  }) as unknown as Response;

test('fetchPluginPackage verifies checksum/metadata/size before review', async () => {
  const manifest = EXAMPLE_PLUGINS[1];
  const entry: RegistryEntry = registryEntryForManifest(manifest, {
    downloadUrl: 'https://example.com/sticky.json',
  });
  const goodFetch = (async () => fakeResponse(JSON.stringify(manifest))) as typeof fetch;
  assert.equal((await fetchPluginPackage(entry, goodFetch)).id, manifest.id);

  const tampered = { ...manifest, entry: `${manifest.entry}\n// evil` };
  const tamperedFetch = (async () => fakeResponse(JSON.stringify(tampered))) as typeof fetch;
  await assert.rejects(() => fetchPluginPackage(entry, tamperedFetch), /Checksum mismatch/);

  const oversizeFetch = (async () =>
    fakeResponse(`{"pad":"${'x'.repeat(300_000)}"}`)) as typeof fetch;
  await assert.rejects(() => fetchPluginPackage(entry, oversizeFetch), /limit/);

  const httpEntry = { ...entry, downloadUrl: 'http://example.com/sticky.json' };
  let called = false;
  const spyFetch = (async () => {
    called = true;
    return fakeResponse('{}');
  }) as typeof fetch;
  await assert.rejects(() => fetchPluginPackage(httpEntry, spyFetch), /https/);
  assert.equal(called, false);

  const downgradeFetch = (async () =>
    fakeResponse(JSON.stringify(manifest), { url: 'http://example.com/sticky.json' })) as typeof fetch;
  await assert.rejects(() => fetchPluginPackage(entry, downgradeFetch), /unsafe URL/);
});

test('fetchRegistry validates the fetched document', async () => {
  const good = (async () => fakeResponse(JSON.stringify(bundledCatalog()))) as typeof fetch;
  assert.equal((await fetchRegistry('https://example.com/r.json', good)).plugins.length, 7);
  const bad = (async () => fakeResponse('{"kind":"nope"}')) as typeof fetch;
  await assert.rejects(() => fetchRegistry('https://example.com/r.json', bad), /Invalid registry/);
});

test('filterRegistryEntries searches text and tags', () => {
  const entries = bundledCatalog().plugins;
  assert.equal(filterRegistryEntries(entries, '', null).length, 7);
  assert.deepEqual(filterRegistryEntries(entries, 'pyramid', null).map((e) => e.id), ['pyramid-builder']);
  assert.ok(filterRegistryEntries(entries, '', 'object-types').length >= 3);
  assert.equal(filterRegistryEntries(entries, 'zzzz', null).length, 0);
});

test('parseInstalledPlugins preserves marketplace fields, drops bad source/sha', () => {
  const manifest = EXAMPLE_PLUGINS[0];
  const [record] = parseInstalledPlugins([
    {
      manifest,
      enabled: false,
      installedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      source: { registryName: 'Bundled catalog', catalogId: 'pyramid-builder' },
      sha256: 'A'.repeat(64),
    },
  ]);
  assert.equal(record.enabled, false);
  assert.equal(record.updatedAt, '2026-01-02T00:00:00.000Z');
  assert.deepEqual(record.source, { registryName: 'Bundled catalog', catalogId: 'pyramid-builder' });
  assert.equal(record.sha256, 'a'.repeat(64));

  const [cleaned] = parseInstalledPlugins([
    {
      manifest,
      enabled: true,
      installedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: 'not-a-date',
      source: { registryUrl: 'http://evil.example.com/r.json', catalogId: 'BAD ID!' },
      sha256: 'nope',
    },
  ]);
  assert.equal(cleaned.updatedAt, undefined);
  assert.equal(cleaned.source, undefined);
  assert.equal(cleaned.sha256, undefined);

  const [nulled] = parseInstalledPlugins([
    { manifest, enabled: true, installedAt: '2026-01-01T00:00:00.000Z', source: null },
  ]);
  assert.equal(nulled.source, null);
});

test('parseSavedRegistries / parsePluginTombstones drop garbage', () => {
  assert.deepEqual(
    parseSavedRegistries([
      { name: 'Good', url: 'https://example.com/r.json' },
      { name: 'Bad', url: 'http://example.com/r.json' },
      { name: 'Dupe', url: 'https://example.com/r.json' },
      'junk',
    ]),
    [{ name: 'Good', url: 'https://example.com/r.json' }],
  );
  assert.deepEqual(
    parsePluginTombstones([
      { id: 'my-tool', deletedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'BAD', deletedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'other-tool', deletedAt: 'junk' },
    ]),
    [{ id: 'my-tool', deletedAt: '2026-01-01T00:00:00.000Z' }],
  );
});

const record = (
  id: string,
  updatedAt: string,
  patch: Partial<InstalledPlugin> = {},
): InstalledPlugin => ({
  manifest: { ...EXAMPLE_PLUGINS[0], id, name: id },
  enabled: true,
  installedAt: '2026-01-01T00:00:00.000Z',
  updatedAt,
  ...patch,
});

test('mergeInstalledPlugins: push local-only, adopt backend-only, LWW, ties to backend', () => {
  const localOnly = record('local-only', '2026-01-03T00:00:00.000Z');
  const backendOnly = record('backend-only', '2026-01-03T00:00:00.000Z');
  const localNewer = record('shared', '2026-01-05T00:00:00.000Z', { enabled: false });
  const backendOlder = record('shared', '2026-01-04T00:00:00.000Z');
  const tieLocal = record('tied', '2026-01-03T00:00:00.000Z', { enabled: false });
  const tieBackend = record('tied', '2026-01-03T00:00:00.000Z', { enabled: true });

  const result = mergeInstalledPlugins(
    [localOnly, localNewer, tieLocal],
    [backendOnly, backendOlder, tieBackend],
  );
  const byId = new Map(result.merged.map((r) => [r.manifest.id, r]));
  assert.equal(byId.size, 4);
  assert.equal(byId.get('shared')?.enabled, false); // local newer wins
  assert.equal(byId.get('tied')?.enabled, true); // tie → backend
  assert.deepEqual(
    result.push.map((p) => [p.record.manifest.id, p.existsOnBackend]).sort(),
    [
      ['local-only', false],
      ['shared', true],
    ],
  );
  assert.deepEqual(result.deleteIds, []);
});

test('mergeInstalledPlugins: legacy records compare on installedAt', () => {
  const legacy: InstalledPlugin = {
    manifest: { ...EXAMPLE_PLUGINS[0], id: 'legacy' },
    enabled: true,
    installedAt: '2026-01-06T00:00:00.000Z',
  };
  const backend = record('legacy', '2026-01-05T00:00:00.000Z', { enabled: false });
  const result = mergeInstalledPlugins([legacy], [backend]);
  assert.equal(result.merged[0].enabled, true);
  assert.equal(result.push.length, 1);
});

test('mergeInstalledPlugins: tombstones delete, resurrect, or clear', () => {
  const deletedAt = '2026-01-04T00:00:00.000Z';
  // Backend copy older than the deletion → delete it remotely.
  let result = mergeInstalledPlugins(
    [],
    [record('gone', '2026-01-03T00:00:00.000Z')],
    [{ id: 'gone', deletedAt }],
  );
  assert.deepEqual(result.merged, []);
  assert.deepEqual(result.deleteIds, ['gone']);
  assert.deepEqual(result.clearTombstoneIds, []); // cleared once DELETE lands

  // Backend copy newer (reinstalled elsewhere) → resurrect + clear.
  result = mergeInstalledPlugins(
    [],
    [record('gone', '2026-01-05T00:00:00.000Z')],
    [{ id: 'gone', deletedAt }],
  );
  assert.equal(result.merged.length, 1);
  assert.deepEqual(result.deleteIds, []);
  assert.deepEqual(result.clearTombstoneIds, ['gone']);

  // Gone everywhere → tombstone is resolved.
  result = mergeInstalledPlugins([], [], [{ id: 'gone', deletedAt }]);
  assert.deepEqual(result.clearTombstoneIds, ['gone']);

  // Reinstalled locally after deleting → tombstone cleared, local kept.
  result = mergeInstalledPlugins(
    [record('gone', '2026-01-06T00:00:00.000Z')],
    [],
    [{ id: 'gone', deletedAt }],
  );
  assert.equal(result.merged.length, 1);
  assert.deepEqual(result.clearTombstoneIds, ['gone']);
  assert.equal(result.push.length, 1);
});
