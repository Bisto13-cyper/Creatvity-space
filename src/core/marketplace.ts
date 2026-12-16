/**
 * Plugin marketplace groundwork — pure logic, no DOM, Node-testable.
 *
 * A REGISTRY is a JSON document listing plugin packages:
 *   {kind:'ves-plugin-registry', version:1, name, description?, homepage?,
 *    plugins:[{id, name, version, author?, description, permissions, tags,
 *              icon?, homepage?, sha256, manifest? | downloadUrl?}]}
 *
 * Trust model: a registry is UNTRUSTED input, exactly like a plugin file.
 * Entries are strictly validated, embedded/downloaded manifests go through
 * validatePluginManifest, entry metadata must match the manifest, and the
 * manifest's sha256 (over its canonical JSON) must match the entry before
 * the user even sees the permission-review step. The checksum proves the
 * package is the one the registry listed — it is NOT a signature and does
 * not make the plugin trustworthy; the sandbox + permission review remain
 * the security boundary. All registry strings are rendered as React text.
 *
 * Canonical JSON (shared contract with the backend): object keys sorted
 * recursively, arrays preserved, compact JSON.stringify, UTF-8 bytes.
 */

import {
  EXAMPLE_PLUGINS,
  PLUGIN_PERMISSIONS,
  cleanPluginIcon,
  validatePluginManifest,
  type InstalledPlugin,
  type PluginManifest,
  type PluginPermission,
} from './plugins';

/* ---------------- limits ---------------- */

export const REGISTRY_KIND = 'ves-plugin-registry';
export const REGISTRY_VERSION = 1;
export const MAX_REGISTRY_ENTRIES = 200;
export const MAX_REGISTRY_TAGS = 10;
/** Cap for a downloaded plugin package (bytes of UTF-8 JSON). */
export const MAX_PLUGIN_PACKAGE_BYTES = 256 * 1024;
/** Cap for a fetched registry document (embedded manifests add up). */
export const MAX_REGISTRY_BYTES = 2 * 1024 * 1024; // mirrors the backend cap
export const MAX_SAVED_REGISTRIES = 20;

const PLUGIN_ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const PERMISSION_SET = new Set<string>(PLUGIN_PERMISSIONS);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/* ---------------- canonical JSON + sha256 ---------------- */

/**
 * Canonical JSON: keys sorted recursively (code-unit order), arrays in
 * order, compact separators. Mirrors JSON.stringify semantics for
 * undefined (dropped in objects, null in arrays) so any parsed JSON value
 * canonicalizes deterministically.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return JSON.stringify(value) ?? 'null';
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  }
  if (isRecord(value)) {
    const parts: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(v)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/**
 * Synchronous pure-TS sha256 (hex) of the UTF-8 encoding of `text`.
 * Chosen over crypto.subtle: no secure-context requirement, sync so
 * registry validation stays a pure function, and identical in Node tests.
 * Packages are capped at 256 KiB, so speed is a non-issue.
 */
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLength = bytes.length * 8;
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const msg = new Uint8Array(paddedLength);
  msg.set(bytes);
  msg[bytes.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLength - 4, bitLength >>> 0);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 2 ** 32));

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let block = 0; block < paddedLength; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) | 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => (x >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

/** Checksum of a manifest object as received (canonical JSON → sha256). */
export function manifestSha256(manifest: unknown): string {
  return sha256Hex(canonicalJson(manifest));
}

/* ---------------- semver + permissions ---------------- */

/**
 * Compare two semver-ish versions: -1 | 0 | 1. Build metadata (+…) is
 * ignored; prereleases sort before their release (1.0.0-alpha < 1.0.0).
 * Invalid input falls back to plain string comparison so UI badges never
 * crash on a hand-written version.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim());
    if (!m) return null;
    return {
      core: [Number(m[1]), Number(m[2]), Number(m[3])],
      pre: m[4] ? m[4].split('.') : null,
    };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return a === b ? 0 : a < b ? -1 : 1;
  for (let i = 0; i < 3; i++) {
    if (pa.core[i] !== pb.core[i]) return pa.core[i] < pb.core[i] ? -1 : 1;
  }
  if (pa.pre === null && pb.pre === null) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    if (i >= pa.pre.length) return -1;
    if (i >= pb.pre.length) return 1;
    const xa = pa.pre[i];
    const xb = pb.pre[i];
    if (xa === xb) continue;
    const na = /^\d+$/.test(xa) ? Number(xa) : null;
    const nb = /^\d+$/.test(xb) ? Number(xb) : null;
    if (na !== null && nb !== null) return na < nb ? -1 : 1;
    if (na !== null) return -1; // numeric identifiers sort before alphanumeric
    if (nb !== null) return 1;
    return xa < xb ? -1 : 1;
  }
  return 0;
}

export interface PermissionDiff {
  added: PluginPermission[];
  removed: PluginPermission[];
  unchanged: PluginPermission[];
}

/** What an update changes permission-wise, in canonical permission order. */
export function permissionDiff(
  installed: readonly PluginPermission[],
  candidate: readonly PluginPermission[],
): PermissionDiff {
  const before = new Set(installed);
  const after = new Set(candidate);
  return {
    added: PLUGIN_PERMISSIONS.filter((p) => after.has(p) && !before.has(p)),
    removed: PLUGIN_PERMISSIONS.filter((p) => before.has(p) && !after.has(p)),
    unchanged: PLUGIN_PERMISSIONS.filter((p) => before.has(p) && after.has(p)),
  };
}

/* ---------------- URLs ---------------- */

/**
 * Registry/package/homepage URLs: https anywhere, or http only on
 * localhost / 127.0.0.1 (local development registries). No credentials,
 * no other schemes — this is also the rule for rendering homepage links.
 */
export function isSafeRegistryUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return url.hostname.length > 0;
  if (url.protocol === 'http:') {
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  }
  return false;
}

/* ---------------- registry types + validation ---------------- */

export interface RegistryEntry {
  id: string;
  name: string;
  version: string;
  author?: string;
  description: string;
  permissions: PluginPermission[];
  tags: string[];
  icon?: string;
  homepage?: string;
  /** sha256 hex of the canonical-JSON manifest. */
  sha256: string;
  /** Embedded package; absent when the package lives at downloadUrl. */
  manifest?: PluginManifest;
  downloadUrl?: string;
}

export interface PluginRegistry {
  kind: typeof REGISTRY_KIND;
  version: typeof REGISTRY_VERSION;
  name: string;
  description?: string;
  homepage?: string;
  plugins: RegistryEntry[];
}

export interface RegistryValidation {
  registry?: PluginRegistry;
  errors: string[];
}

function cleanText(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v.trim() && v.trim().length <= max && !/[\u0000-\u001f]/.test(v)
    ? v.trim()
    : undefined;
}

function validateEntry(raw: unknown, index: number, errors: string[]): RegistryEntry | null {
  const label = `plugins[${index}]`;
  if (!isRecord(raw)) {
    errors.push(`${label} must be an object.`);
    return null;
  }
  const before = errors.length;
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (id.length < 2 || id.length > 64 || !PLUGIN_ID_RE.test(id)) {
    errors.push(`${label}.id must be kebab-case, 2–64 chars.`);
  }
  const name = cleanText(raw.name, 80);
  if (!name) errors.push(`${label}.name must be a non-empty string of at most 80 chars.`);
  const version = typeof raw.version === 'string' ? raw.version : '';
  if (!SEMVER_RE.test(version)) errors.push(`${label}.version must be semver-like, e.g. "1.0.0".`);
  let author: string | undefined;
  if (raw.author !== undefined) {
    author = cleanText(raw.author, 80);
    if (!author) errors.push(`${label}.author must be a string of at most 80 chars.`);
  }
  const description = cleanText(raw.description, 500);
  if (!description) {
    errors.push(`${label}.description must be a non-empty string of at most 500 chars.`);
  }
  const permissions: PluginPermission[] = [];
  if (!Array.isArray(raw.permissions)) {
    errors.push(`${label}.permissions must be an array.`);
  } else {
    for (const perm of raw.permissions) {
      if (typeof perm !== 'string' || !PERMISSION_SET.has(perm)) {
        errors.push(`${label}.permissions contains unknown permission ${JSON.stringify(perm)}.`);
      } else if (!permissions.includes(perm as PluginPermission)) {
        permissions.push(perm as PluginPermission);
      }
    }
  }
  const tags: string[] = [];
  if (raw.tags !== undefined && !Array.isArray(raw.tags)) {
    errors.push(`${label}.tags must be an array of strings.`);
  } else if (Array.isArray(raw.tags)) {
    if (raw.tags.length > MAX_REGISTRY_TAGS) {
      errors.push(`${label}.tags has ${raw.tags.length} entries; the limit is ${MAX_REGISTRY_TAGS}.`);
    }
    for (const tag of raw.tags) {
      const cleaned = cleanText(tag, 32);
      if (!cleaned) {
        errors.push(`${label}.tags entries must be strings of 1–32 chars.`);
      } else if (!tags.includes(cleaned)) {
        tags.push(cleaned);
      }
    }
  }
  let icon: string | undefined;
  if (raw.icon !== undefined) {
    if (typeof raw.icon !== 'string' || raw.icon.length > 32) {
      errors.push(`${label}.icon must be a short string (emoji/symbol).`);
    } else {
      icon = cleanPluginIcon(raw.icon);
    }
  }
  let homepage: string | undefined;
  if (raw.homepage !== undefined) {
    if (!isSafeRegistryUrl(raw.homepage)) {
      errors.push(`${label}.homepage must be an https URL (or http://localhost…).`);
    } else {
      homepage = raw.homepage;
    }
  }
  const sha256 = typeof raw.sha256 === 'string' ? raw.sha256.toLowerCase() : '';
  if (!SHA256_HEX_RE.test(sha256)) {
    errors.push(`${label}.sha256 must be 64 hex characters.`);
  }
  let downloadUrl: string | undefined;
  if (raw.downloadUrl !== undefined) {
    if (!isSafeRegistryUrl(raw.downloadUrl)) {
      errors.push(`${label}.downloadUrl must be an https URL (or http://localhost…).`);
    } else {
      downloadUrl = raw.downloadUrl;
    }
  }
  let manifest: PluginManifest | undefined;
  if (raw.manifest !== undefined) {
    const validated = validatePluginManifest(raw.manifest);
    if (!validated.manifest) {
      for (const err of validated.errors) errors.push(`${label}.manifest: ${err}`);
    } else {
      manifest = validated.manifest;
      // The listing must not lie about the package it embeds.
      if (manifest.id !== id) errors.push(`${label}.id "${id}" does not match manifest id "${manifest.id}".`);
      if (name && manifest.name !== name) errors.push(`${label}.name does not match the manifest name.`);
      if (manifest.version !== version) {
        errors.push(`${label}.version "${version}" does not match manifest version "${manifest.version}".`);
      }
      if ((manifest.author ?? undefined) !== author) {
        errors.push(`${label}.author does not match the manifest author.`);
      }
      if (description && manifest.description !== description) {
        errors.push(`${label}.description does not match the manifest description.`);
      }
      const manifestPerms = new Set(manifest.permissions);
      if (
        manifestPerms.size !== permissions.length ||
        permissions.some((p) => !manifestPerms.has(p))
      ) {
        errors.push(`${label}.permissions do not match the manifest permissions.`);
      }
      if (SHA256_HEX_RE.test(sha256) && manifestSha256(raw.manifest) !== sha256) {
        errors.push(`${label}.sha256 does not match the embedded manifest (checksum mismatch).`);
      }
    }
  }
  if (raw.manifest === undefined && downloadUrl === undefined && raw.downloadUrl === undefined) {
    errors.push(`${label} needs either an embedded "manifest" or a "downloadUrl".`);
  }
  if (errors.length > before || !name || !description) return null;
  return {
    id,
    name,
    version,
    ...(author ? { author } : {}),
    description,
    permissions,
    tags,
    ...(icon ? { icon } : {}),
    ...(homepage ? { homepage } : {}),
    sha256,
    ...(manifest ? { manifest } : {}),
    ...(downloadUrl ? { downloadUrl } : {}),
  };
}

/**
 * Strict registry validation, mirroring the backend. Any error rejects the
 * whole registry (nothing half-imports). Embedded manifests are validated,
 * metadata-matched, and checksum-verified here; downloadUrl entries are
 * verified at install time by fetchPluginPackage.
 */
export function validateRegistry(raw: unknown): RegistryValidation {
  const errors: string[] = [];
  if (!isRecord(raw)) return { errors: ['Registry must be a JSON object.'] };
  if (raw.kind !== REGISTRY_KIND) {
    errors.push(`"kind" must be "${REGISTRY_KIND}" (got ${JSON.stringify(raw.kind)}).`);
  }
  if (raw.version !== REGISTRY_VERSION) {
    errors.push(`"version" must be ${REGISTRY_VERSION} (got ${JSON.stringify(raw.version)}).`);
  }
  const name = cleanText(raw.name, 80);
  if (!name) errors.push('"name" must be a non-empty string of at most 80 chars.');
  let description: string | undefined;
  if (raw.description !== undefined) {
    description = cleanText(raw.description, 500);
    if (!description) errors.push('"description" must be a string of at most 500 chars.');
  }
  let homepage: string | undefined;
  if (raw.homepage !== undefined) {
    if (!isSafeRegistryUrl(raw.homepage)) {
      errors.push('"homepage" must be an https URL (or http://localhost…).');
    } else {
      homepage = raw.homepage;
    }
  }
  const plugins: RegistryEntry[] = [];
  if (!Array.isArray(raw.plugins)) {
    errors.push('"plugins" must be an array.');
  } else {
    if (raw.plugins.length > MAX_REGISTRY_ENTRIES) {
      errors.push(`Registry lists ${raw.plugins.length} plugins; the limit is ${MAX_REGISTRY_ENTRIES}.`);
    }
    const seen = new Set<string>();
    raw.plugins.forEach((entry, index) => {
      const validated = validateEntry(entry, index, errors);
      if (!validated) return;
      if (seen.has(validated.id)) {
        errors.push(`Duplicate plugin id "${validated.id}" in registry.`);
        return;
      }
      seen.add(validated.id);
      plugins.push(validated);
    });
  }
  if (errors.length > 0 || !name) return { errors };
  return {
    errors,
    registry: {
      kind: REGISTRY_KIND,
      version: REGISTRY_VERSION,
      name,
      ...(description ? { description } : {}),
      ...(homepage ? { homepage } : {}),
      plugins,
    },
  };
}

export function parseRegistryJson(text: string): RegistryValidation {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { errors: [`Not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  return validateRegistry(raw);
}

/**
 * Async checksum check for one entry's manifest (embedded or downloaded).
 * Async signature keeps the door open to crypto.subtle; today it wraps the
 * sync pure implementation.
 */
export async function verifyEntryChecksum(
  entry: Pick<RegistryEntry, 'sha256'>,
  manifest: unknown,
): Promise<boolean> {
  return SHA256_HEX_RE.test(entry.sha256) && manifestSha256(manifest) === entry.sha256.toLowerCase();
}

/* ---------------- fetching (registry + packages) ---------------- */

type FetchFn = typeof fetch;

async function fetchTextCapped(
  url: string,
  maxBytes: number,
  fetchFn: FetchFn,
  what: string,
): Promise<string> {
  if (!isSafeRegistryUrl(url)) {
    throw new Error(`${what} URL must be https (or http://localhost…): ${url}`);
  }
  let res: Response;
  try {
    res = await fetchFn(url, { credentials: 'omit', redirect: 'follow' });
  } catch {
    throw new Error(`Could not fetch ${what} from ${url} (network error or CORS).`);
  }
  // A redirect must not downgrade us to plain http on a public host.
  if (res.url && !isSafeRegistryUrl(res.url)) {
    throw new Error(`${what} redirected to an unsafe URL: ${res.url}`);
  }
  if (!res.ok) throw new Error(`Fetching ${what} failed: HTTP ${res.status}.`);
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`${what} is ${declared.toLocaleString()} bytes; the limit is ${maxBytes.toLocaleString()}.`);
  }
  const text = await res.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new Error(`${what} exceeds the ${maxBytes.toLocaleString()}-byte limit.`);
  }
  return text;
}

/** Fetch + validate a registry document from a user-supplied URL. */
export async function fetchRegistry(
  url: string,
  fetchFn: FetchFn = fetch,
): Promise<PluginRegistry> {
  const text = await fetchTextCapped(url, MAX_REGISTRY_BYTES, fetchFn, 'Registry');
  const { registry, errors } = parseRegistryJson(text);
  if (!registry) throw new Error(`Invalid registry: ${errors.join(' ')}`);
  return registry;
}

/**
 * Fetch a downloadUrl package and verify it against its registry entry:
 * size cap, manifest validation, metadata match, checksum — all before
 * the permission-review step. Returns the validated manifest.
 */
export async function fetchPluginPackage(
  entry: RegistryEntry,
  fetchFn: FetchFn = fetch,
): Promise<PluginManifest> {
  if (entry.manifest) return entry.manifest;
  if (!entry.downloadUrl) throw new Error(`"${entry.name}" has no package to download.`);
  const text = await fetchTextCapped(
    entry.downloadUrl,
    MAX_PLUGIN_PACKAGE_BYTES,
    fetchFn,
    `Plugin package "${entry.id}"`,
  );
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`Plugin package "${entry.id}" is not valid JSON.`);
  }
  const { manifest, errors } = validatePluginManifest(raw);
  if (!manifest) {
    throw new Error(`Plugin package "${entry.id}" is invalid: ${errors.join(' ')}`);
  }
  if (
    manifest.id !== entry.id ||
    manifest.version !== entry.version ||
    manifest.name !== entry.name ||
    (manifest.author ?? undefined) !== entry.author ||
    manifest.description !== entry.description ||
    manifest.permissions.length !== entry.permissions.length ||
    manifest.permissions.some((p) => !entry.permissions.includes(p))
  ) {
    throw new Error(
      `Downloaded package metadata does not match the registry listing for "${entry.id}" — refusing to install.`,
    );
  }
  if (!(await verifyEntryChecksum(entry, raw))) {
    throw new Error(
      `Checksum mismatch for "${entry.id}": the downloaded package is not the one the registry listed — refusing to install.`,
    );
  }
  return manifest;
}

/* ---------------- bundled catalog (built-in examples) ---------------- */

/** Tags/icons for the seven built-in examples (ids match EXAMPLE_PLUGINS). */
export const EXAMPLE_PLUGIN_META: Record<string, { icon: string; tags: string[] }> = {
  'pyramid-builder': { icon: '🔺', tags: ['diagrams', 'pyramid', 'builder'] },
  'sticky-note-pro': { icon: '🟨', tags: ['notes', 'object-types', 'productivity'] },
  'project-stats': { icon: '📊', tags: ['stats', 'analysis', 'productivity'] },
  'mind-map-builder': { icon: '🧠', tags: ['diagrams', 'mind-map', 'brainstorming'] },
  'color-palette': { icon: '🎨', tags: ['design', 'color', 'object-types'] },
  'task-board': { icon: '🗂️', tags: ['productivity', 'tasks', 'object-types'] },
  'idea-dice': { icon: '🎲', tags: ['creativity', 'prompts', 'random'] },
};

/** Build one registry entry for a manifest (publishing + bundled catalog). */
export function registryEntryForManifest(
  manifest: PluginManifest,
  options: { tags?: string[]; icon?: string; homepage?: string; downloadUrl?: string } = {},
): RegistryEntry {
  const meta = EXAMPLE_PLUGIN_META[manifest.id];
  const tags = [...new Set((options.tags ?? meta?.tags ?? []).map((t) => t.trim()).filter(Boolean))]
    .slice(0, MAX_REGISTRY_TAGS)
    .map((t) => t.slice(0, 32));
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    ...(manifest.author ? { author: manifest.author } : {}),
    description: manifest.description,
    permissions: [...manifest.permissions],
    tags,
    icon: cleanPluginIcon(options.icon ?? meta?.icon ?? '🧩'),
    ...(options.homepage && isSafeRegistryUrl(options.homepage)
      ? { homepage: options.homepage }
      : {}),
    sha256: manifestSha256(manifest),
    ...(options.downloadUrl && isSafeRegistryUrl(options.downloadUrl)
      ? { downloadUrl: options.downloadUrl }
      : { manifest }),
  };
}

/**
 * The bundled catalog, generated client-side from the built-in examples.
 * Used as the offline fallback when the backend catalog is unreachable —
 * the Marketplace tab always has something real to show.
 */
export function bundledCatalog(): PluginRegistry {
  return {
    kind: REGISTRY_KIND,
    version: REGISTRY_VERSION,
    // Name/description match the backend catalog so provenance badges
    // read the same online and offline.
    name: 'Visual Explanation Studio — Bundled Catalog',
    description:
      'Example plugins bundled with Visual Explanation Studio. Each entry embeds its manifest; sha256 is the canonical-JSON checksum.',
    plugins: EXAMPLE_PLUGINS.map((manifest) => registryEntryForManifest(manifest)),
  };
}

/** Search + tag filter for marketplace cards (pure; UI holds the state). */
export function filterRegistryEntries(
  entries: readonly RegistryEntry[],
  query: string,
  tag: string | null,
): RegistryEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (tag && !entry.tags.includes(tag)) return false;
    if (!q) return true;
    const haystack = [entry.id, entry.name, entry.author ?? '', entry.description, ...entry.tags]
      .join(' ')
      .toLowerCase();
    return q.split(/\s+/).every((word) => haystack.includes(word));
  });
}

/* ---------------- saved registries (localStorage shape) ---------------- */

export interface SavedRegistry {
  name: string;
  url: string;
}

/** Parse the persisted custom-registry list; garbage entries are dropped. */
export function parseSavedRegistries(raw: unknown): SavedRegistry[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedRegistry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item) || !isSafeRegistryUrl(item.url) || seen.has(item.url)) continue;
    seen.add(item.url);
    out.push({ name: cleanText(item.name, 80) ?? item.url, url: item.url });
    if (out.length >= MAX_SAVED_REGISTRIES) break;
  }
  return out;
}

/* ---------------- backend sync merge (last-writer-wins) ---------------- */

export interface PluginTombstone {
  id: string;
  deletedAt: string;
}

export function parsePluginTombstones(raw: unknown): PluginTombstone[] {
  if (!Array.isArray(raw)) return [];
  const out: PluginTombstone[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== 'string' || !PLUGIN_ID_RE.test(item.id) || seen.has(item.id)) continue;
    if (typeof item.deletedAt !== 'string' || Number.isNaN(Date.parse(item.deletedAt))) continue;
    seen.add(item.id);
    out.push({ id: item.id, deletedAt: item.deletedAt });
  }
  return out;
}

/** The timestamp sync compares: updatedAt, falling back to installedAt. */
export function pluginRecordTime(record: InstalledPlugin): number {
  const t = Date.parse(record.updatedAt ?? record.installedAt);
  return Number.isNaN(t) ? 0 : t;
}

export interface PluginMergeResult {
  /** The merged installed list to persist locally. */
  merged: InstalledPlugin[];
  /** Local records the backend needs (create when !existsOnBackend). */
  push: Array<{ record: InstalledPlugin; existsOnBackend: boolean }>;
  /** Backend records to DELETE (tombstoned locally, not newer remotely). */
  deleteIds: string[];
  /** Tombstones that are resolved and can be forgotten. */
  clearTombstoneIds: string[];
}

/**
 * Merge local + backend plugin records, last-writer-wins per id on
 * updatedAt (installedAt for legacy records). Ties go to the backend.
 * Deletions: a local tombstone deletes the backend copy when the backend
 * record is not newer than the deletion; a NEWER backend record (someone
 * reinstalled/updated it elsewhere after the delete) resurrects the
 * plugin locally and clears the tombstone — documented, deliberate LWW.
 */
export function mergeInstalledPlugins(
  local: readonly InstalledPlugin[],
  backend: readonly InstalledPlugin[],
  tombstones: readonly PluginTombstone[] = [],
): PluginMergeResult {
  const localById = new Map(local.map((p) => [p.manifest.id, p]));
  const backendById = new Map(backend.map((p) => [p.manifest.id, p]));
  const tombstoneById = new Map(tombstones.map((t) => [t.id, t]));
  const merged: InstalledPlugin[] = [];
  const push: PluginMergeResult['push'] = [];
  const deleteIds: string[] = [];
  const clearTombstoneIds: string[] = [];

  const ids = new Set([...localById.keys(), ...backendById.keys(), ...tombstoneById.keys()]);
  for (const id of ids) {
    const localRecord = localById.get(id);
    const backendRecord = backendById.get(id);
    const tombstone = tombstoneById.get(id);

    if (tombstone && !localRecord) {
      if (!backendRecord) {
        clearTombstoneIds.push(id); // already gone everywhere
        continue;
      }
      if (pluginRecordTime(backendRecord) > Date.parse(tombstone.deletedAt)) {
        merged.push(backendRecord); // resurrected by a newer remote change
        clearTombstoneIds.push(id);
      } else {
        deleteIds.push(id); // caller clears the tombstone once DELETE lands
      }
      continue;
    }
    if (tombstone && localRecord) clearTombstoneIds.push(id); // reinstalled locally

    if (localRecord && backendRecord) {
      if (pluginRecordTime(localRecord) > pluginRecordTime(backendRecord)) {
        merged.push(localRecord);
        push.push({ record: localRecord, existsOnBackend: true });
      } else {
        merged.push(backendRecord);
      }
    } else if (localRecord) {
      merged.push(localRecord);
      push.push({ record: localRecord, existsOnBackend: false });
    } else if (backendRecord) {
      merged.push(backendRecord);
    }
  }
  return { merged, push, deleteIds, clearTombstoneIds };
}
