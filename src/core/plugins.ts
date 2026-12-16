/**
 * Plugin system core (Phase 7) — pure logic, no DOM, Node-testable.
 *
 * SECURITY MODEL — same boundary as the Code Studio, read before touching:
 * A plugin is UNTRUSTED code. Its entry script never runs in the app's main
 * context. It runs only inside a sandboxed iframe (sandbox="allow-scripts",
 * deliberately NO allow-same-origin → opaque origin, CSP-locked document:
 * no network, no storage, no parent DOM). The frame talks to the host only
 * via postMessage; every message is shape-validated here, the host checks
 * event.source is exactly that frame, and every API request is checked
 * against the plugin's declared permissions before it can touch anything.
 * Mutations reuse the Code Studio validation (core/code.ts) and commit as
 * one undo step only on success.
 *
 * EXECUTION MODEL — stateless re-run (chosen over a persistent frame):
 * There is no long-lived plugin frame to leak CPU, wedge, or accumulate
 * state. Enabling a plugin runs its entry once in a fresh sandbox purely
 * to collect registerTool/registerObjectType declarations. Clicking a tool
 * creates ANOTHER fresh sandbox, re-runs the entry (top level should only
 * register), then invokes the registered handler with a context. Tradeoff:
 * top-level side effects re-run per invocation and in-memory state does not
 * survive between clicks — plugins persist state via plugin.storage. In
 * exchange every run is crash-isolated, time-capped, and killable.
 *
 * Plugin objects are host-rendered cards (type 'plugin'): plugins supply
 * data (title/icon/text/colors), never DOM or HTML. If a plugin is
 * disabled or uninstalled its objects remain readable, movable, deletable
 * cards labeled with the plugin id — graceful degradation by design.
 */

import { MAX_LOG_TEXT_LENGTH } from './code';

/* ---------------- limits ---------------- */

export const PLUGIN_KIND = 'ves-plugin';
export const PLUGIN_MANIFEST_VERSION = 1;
export const PLUGIN_API_VERSION = 1;
/** Max entry-script length (chars). */
export const MAX_PLUGIN_ENTRY_LENGTH = 100_000;
/** Wall-clock budget for a registration run (enable/install). */
export const PLUGIN_REGISTER_TIMEOUT_MS = 2_000;
/** Wall-clock budget for one tool invocation. */
export const PLUGIN_INVOKE_TIMEOUT_MS = 5_000;
export const MAX_PLUGIN_TOOLS = 20;
export const MAX_PLUGIN_OBJECT_TYPES = 20;
/** Total JSON bytes one plugin may keep in plugin.storage. */
export const MAX_PLUGIN_STORAGE_BYTES = 64 * 1024;
export const MAX_PLUGIN_STORAGE_KEYS = 100;
export const MAX_PLUGIN_STORAGE_KEY_LENGTH = 128;

/* ---------------- manifest ---------------- */

export const PLUGIN_PERMISSIONS = [
  'objects:read',
  'objects:write',
  'pages:read',
  'pages:write',
  'animate',
  'storage',
  'log',
] as const;
export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];
const PERMISSION_SET = new Set<string>(PLUGIN_PERMISSIONS);

export const PERMISSION_DESCRIPTIONS: Record<PluginPermission, string> = {
  'objects:read': 'Read objects and the current selection',
  'objects:write': 'Create, update, and remove objects',
  'pages:read': 'Read the page list and current page',
  'pages:write': 'Rename pages',
  animate: 'Play object animations',
  storage: 'Keep small key-value data in this browser',
  log: 'Write to the plugin console',
};

export interface PluginManifest {
  kind: typeof PLUGIN_KIND;
  manifestVersion: number;
  id: string;
  name: string;
  version: string;
  author?: string;
  description: string;
  permissions: PluginPermission[];
  entry: string;
}

export interface ManifestValidation {
  manifest?: PluginManifest;
  errors: string[];
}

const PLUGIN_ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Strict manifest validation. Any error means nothing is installed.
 * Unknown extra fields are ignored (forward compatibility), but every
 * known field is type- and range-checked.
 */
export function validatePluginManifest(raw: unknown): ManifestValidation {
  const errors: string[] = [];
  if (!isRecord(raw)) return { errors: ['Plugin must be a JSON object.'] };
  if (raw.kind !== PLUGIN_KIND) {
    errors.push(`"kind" must be "${PLUGIN_KIND}" (got ${JSON.stringify(raw.kind)}).`);
  }
  if (raw.manifestVersion !== PLUGIN_MANIFEST_VERSION) {
    errors.push(
      `"manifestVersion" must be ${PLUGIN_MANIFEST_VERSION} (got ${JSON.stringify(raw.manifestVersion)}).`,
    );
  }
  const id = raw.id;
  if (typeof id !== 'string' || id.length < 2 || id.length > 64 || !PLUGIN_ID_RE.test(id)) {
    errors.push('"id" must be kebab-case (lowercase letters, digits, hyphens), 2–64 chars, starting with a letter.');
  }
  const name = raw.name;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) {
    errors.push('"name" must be a non-empty string of at most 80 chars.');
  }
  const version = raw.version;
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
    errors.push('"version" must be semver-like, e.g. "1.0.0".');
  }
  if (raw.author !== undefined && (typeof raw.author !== 'string' || raw.author.length > 80)) {
    errors.push('"author" must be a string of at most 80 chars.');
  }
  const description = raw.description;
  if (typeof description !== 'string' || !description.trim() || description.length > 500) {
    errors.push('"description" must be a non-empty string of at most 500 chars.');
  }
  const permissions: PluginPermission[] = [];
  if (!Array.isArray(raw.permissions)) {
    errors.push('"permissions" must be an array (use [] for a plugin that only registers object types).');
  } else {
    for (const perm of raw.permissions) {
      if (typeof perm !== 'string' || !PERMISSION_SET.has(perm)) {
        errors.push(
          `Unknown permission ${JSON.stringify(perm)}. Known: ${PLUGIN_PERMISSIONS.join(', ')}.`,
        );
      } else if (!permissions.includes(perm as PluginPermission)) {
        permissions.push(perm as PluginPermission);
      }
    }
  }
  const entry = raw.entry;
  if (typeof entry !== 'string' || !entry.trim()) {
    errors.push('"entry" must be the plugin JavaScript source as a non-empty string.');
  } else if (entry.length > MAX_PLUGIN_ENTRY_LENGTH) {
    errors.push(
      `"entry" is ${entry.length.toLocaleString()} chars; the limit is ${MAX_PLUGIN_ENTRY_LENGTH.toLocaleString()}.`,
    );
  }
  if (errors.length > 0) return { errors };
  return {
    errors,
    manifest: {
      kind: PLUGIN_KIND,
      manifestVersion: PLUGIN_MANIFEST_VERSION,
      id: id as string,
      name: (name as string).trim(),
      version: version as string,
      ...(typeof raw.author === 'string' && raw.author.trim()
        ? { author: raw.author.trim() }
        : {}),
      description: (description as string).trim(),
      permissions,
      entry: entry as string,
    },
  };
}

export function parsePluginJson(text: string): ManifestValidation {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { errors: [`Not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  return validatePluginManifest(raw);
}

/* ---------------- installed registry (localStorage shape) ---------------- */

/** Where an installed plugin came from (marketplace provenance). */
export interface PluginSource {
  registryName?: string;
  registryUrl?: string;
  catalogId?: string;
}

export interface InstalledPlugin {
  manifest: PluginManifest;
  enabled: boolean;
  installedAt: string;
  /** Last local/backend change; sync merges last-writer-wins on this. */
  updatedAt?: string;
  /** Marketplace provenance; null/absent = installed from file/paste. */
  source?: PluginSource | null;
  /** sha256 (hex) of the canonical-JSON manifest, when known/verified. */
  sha256?: string;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

/**
 * Validate a persisted source object. Returns the cleaned source, null for
 * an explicit null, or undefined when absent/invalid (provenance is
 * decoration — a bad source never invalidates the plugin itself).
 */
export function parsePluginSource(raw: unknown): PluginSource | null | undefined {
  if (raw === null) return null;
  if (!isRecord(raw)) return undefined;
  const clean = (v: unknown, max: number): string | undefined =>
    typeof v === 'string' && v.trim() && v.trim().length <= max && !/[\u0000-\u001f]/.test(v)
      ? v.trim()
      : undefined;
  const source: PluginSource = {};
  const registryName = clean(raw.registryName, 120);
  if (registryName) source.registryName = registryName;
  const registryUrl = clean(raw.registryUrl, 2048);
  // Only keep URLs that could have come from a validated registry.
  if (registryUrl && /^https:\/\/[^\s]+$/i.test(registryUrl)) source.registryUrl = registryUrl;
  else if (registryUrl && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?([/?#][^\s]*)?$/i.test(registryUrl)) {
    source.registryUrl = registryUrl;
  }
  const catalogId = clean(raw.catalogId, 64);
  if (catalogId && PLUGIN_ID_RE.test(catalogId)) source.catalogId = catalogId;
  return Object.keys(source).length > 0 ? source : undefined;
}

const isIsoDate = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));

/** Parse the persisted registry; invalid entries are dropped, never fatal. */
export function parseInstalledPlugins(raw: unknown): InstalledPlugin[] {
  if (!Array.isArray(raw)) return [];
  const out: InstalledPlugin[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const { manifest } = validatePluginManifest(item.manifest);
    if (!manifest || seen.has(manifest.id)) continue;
    seen.add(manifest.id);
    const source = parsePluginSource(item.source);
    out.push({
      manifest,
      enabled: item.enabled !== false,
      installedAt: isIsoDate(item.installedAt) ? item.installedAt : new Date(0).toISOString(),
      ...(isIsoDate(item.updatedAt) ? { updatedAt: item.updatedAt } : {}),
      ...(source !== undefined ? { source } : {}),
      ...(typeof item.sha256 === 'string' && SHA256_HEX_RE.test(item.sha256)
        ? { sha256: item.sha256.toLowerCase() }
        : {}),
    });
  }
  return out;
}

/* ---------------- registrations ---------------- */

export interface PluginToolRegistration {
  pluginId: string;
  id: string;
  title: string;
  icon: string;
}

export interface PluginObjectTypeDefaults {
  text: string;
  fill: string;
  color: string;
  fontSize: number;
  width: number;
  height: number;
}

export interface PluginObjectTypeRegistration {
  pluginId: string;
  id: string;
  title: string;
  icon: string;
  defaults: PluginObjectTypeDefaults;
}

export interface PluginRegistrations {
  tools: PluginToolRegistration[];
  objectTypes: PluginObjectTypeRegistration[];
}

const REG_ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const COLOR_RE =
  /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.,\s%]+\)|hsla?\(\s*[\d.,\s%deg]+\)|[a-z]+)$/i;

function cleanLabel(value: unknown, fallback: string, max = 48): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;
}

/** Sanitize an icon for text rendering (also used for marketplace cards). */
export function cleanPluginIcon(value: unknown): string {
  // Icons are rendered as text (emoji/symbol). Cap length; strip controls
  // and angle brackets so an icon can never smuggle markup anywhere.
  if (typeof value !== 'string') return '🧩';
  const icon = value.replace(/[\u0000-\u001f<>&"']/g, '').trim().slice(0, 8);
  return icon || '🧩';
}

function cleanColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length <= 64 && COLOR_RE.test(value.trim())
    ? value.trim()
    : fallback;
}

function clampNum(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/**
 * Validate the tool/object-type declarations a registration run reported.
 * Bad entries are dropped with warnings; caps are enforced. The pluginId
 * is stamped by the HOST from the manifest — a plugin cannot register
 * tools or types under another plugin's identity.
 */
export function validateRegistrations(
  pluginId: string,
  raw: unknown,
): { registrations: PluginRegistrations; warnings: string[] } {
  const warnings: string[] = [];
  const tools: PluginToolRegistration[] = [];
  const objectTypes: PluginObjectTypeRegistration[] = [];
  if (!isRecord(raw)) {
    return { registrations: { tools, objectTypes }, warnings: ['Plugin reported no registrations.'] };
  }
  const rawTools = Array.isArray(raw.tools) ? raw.tools : [];
  const seenTools = new Set<string>();
  for (const t of rawTools) {
    if (tools.length >= MAX_PLUGIN_TOOLS) {
      warnings.push(`Tool limit reached (${MAX_PLUGIN_TOOLS}); extra tools ignored.`);
      break;
    }
    if (!isRecord(t) || typeof t.id !== 'string' || !REG_ID_RE.test(t.id) || t.id.length > 64) {
      warnings.push(`Ignored a tool with invalid id ${JSON.stringify(isRecord(t) ? t.id : t)} (kebab-case required).`);
      continue;
    }
    if (seenTools.has(t.id)) {
      warnings.push(`Duplicate tool id "${t.id}" ignored.`);
      continue;
    }
    seenTools.add(t.id);
    tools.push({
      pluginId,
      id: t.id,
      title: cleanLabel(t.title, t.id),
      icon: cleanPluginIcon(t.icon),
    });
  }
  const rawTypes = Array.isArray(raw.objectTypes) ? raw.objectTypes : [];
  const seenTypes = new Set<string>();
  for (const t of rawTypes) {
    if (objectTypes.length >= MAX_PLUGIN_OBJECT_TYPES) {
      warnings.push(`Object-type limit reached (${MAX_PLUGIN_OBJECT_TYPES}); extra types ignored.`);
      break;
    }
    if (!isRecord(t) || typeof t.id !== 'string' || !REG_ID_RE.test(t.id) || t.id.length > 64) {
      warnings.push(`Ignored an object type with invalid id ${JSON.stringify(isRecord(t) ? t.id : t)} (kebab-case required).`);
      continue;
    }
    if (seenTypes.has(t.id)) {
      warnings.push(`Duplicate object-type id "${t.id}" ignored.`);
      continue;
    }
    seenTypes.add(t.id);
    const d = isRecord(t.defaults) ? t.defaults : {};
    objectTypes.push({
      pluginId,
      id: t.id,
      title: cleanLabel(t.title, t.id),
      icon: cleanPluginIcon(t.icon),
      defaults: {
        text: typeof d.text === 'string' ? d.text.slice(0, 5_000) : cleanLabel(t.title, t.id),
        fill: cleanColor(d.fill, '#2a2e45'),
        color: cleanColor(d.color, '#f4f4f8'),
        fontSize: clampNum(d.fontSize, 16, 6, 200),
        width: clampNum(d.width, 220, 24, 10_000),
        height: clampNum(d.height, 150, 24, 10_000),
      },
    });
  }
  return { registrations: { tools, objectTypes }, warnings };
}

/* ---------------- permission gating ---------------- */

/** Every method a plugin frame may request, and the permission it needs.
 *  `null` = always allowed (logging, identity). */
export const PLUGIN_METHOD_PERMISSIONS: Record<string, PluginPermission | null> = {
  'objects.list': 'objects:read',
  'objects.get': 'objects:read',
  selection: 'objects:read',
  'objects.create': 'objects:write',
  'objects.update': 'objects:write',
  'objects.remove': 'objects:write',
  'page.current': 'pages:read',
  'pages.list': 'pages:read',
  'pages.rename': 'pages:write',
  animate: 'animate',
  'storage.get': 'storage',
  'storage.set': 'storage',
  'storage.remove': 'storage',
};

export const PLUGIN_METHODS = Object.keys(PLUGIN_METHOD_PERMISSIONS);
const PLUGIN_METHOD_SET = new Set(PLUGIN_METHODS);

export function permissionForMethod(method: string): PluginPermission | null | undefined {
  return method in PLUGIN_METHOD_PERMISSIONS
    ? PLUGIN_METHOD_PERMISSIONS[method]
    : undefined;
}

export function isMethodAllowed(
  permissions: readonly PluginPermission[],
  method: string,
): boolean {
  const needed = permissionForMethod(method);
  if (needed === undefined) return false; // unknown method: never allowed
  if (needed === null) return true;
  return permissions.includes(needed);
}

export function permissionDeniedMessage(
  pluginName: string,
  method: string,
): string {
  const needed = permissionForMethod(method);
  return `Plugin "${pluginName}" called ${method} without the "${needed}" permission. Add it to the manifest permissions and reinstall to allow this.`;
}

/* ---------------- plugin storage caps ---------------- */

export type PluginStorageData = Record<string, unknown>;

export function storageBytes(data: PluginStorageData): number {
  try {
    return new TextEncoder().encode(JSON.stringify(data)).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Validate one storage.set against caps. Returns the next data object or
 * an error string. Values must be JSON-serializable plain data.
 */
export function applyStorageSet(
  data: PluginStorageData,
  key: unknown,
  value: unknown,
): { data: PluginStorageData } | { error: string } {
  if (
    typeof key !== 'string' ||
    !key ||
    key.length > MAX_PLUGIN_STORAGE_KEY_LENGTH ||
    /[\u0000-\u001f]/.test(key)
  ) {
    return { error: `Storage key must be a string of 1–${MAX_PLUGIN_STORAGE_KEY_LENGTH} chars.` };
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return { error: 'Storage value must be JSON-serializable plain data.' };
  }
  if (serialized === undefined) {
    return { error: 'Storage value must be JSON-serializable plain data (not undefined/function).' };
  }
  const next = { ...data, [key]: JSON.parse(serialized) as unknown };
  if (Object.keys(next).length > MAX_PLUGIN_STORAGE_KEYS) {
    return { error: `Storage key limit reached (${MAX_PLUGIN_STORAGE_KEYS} keys).` };
  }
  if (storageBytes(next) > MAX_PLUGIN_STORAGE_BYTES) {
    return {
      error: `Storage limit reached (${Math.round(MAX_PLUGIN_STORAGE_BYTES / 1024)} KB per plugin).`,
    };
  }
  return { data: next };
}

export function applyStorageRemove(
  data: PluginStorageData,
  key: unknown,
): { data: PluginStorageData } | { error: string } {
  if (typeof key !== 'string' || !key) return { error: 'Storage key must be a non-empty string.' };
  const next = { ...data };
  delete next[key];
  return { data: next };
}

/** Parse persisted plugin storage; garbage becomes empty, never fatal. */
export function parsePluginStorage(raw: unknown): Record<string, PluginStorageData> {
  if (!isRecord(raw)) return {};
  const out: Record<string, PluginStorageData> = {};
  for (const [pluginId, data] of Object.entries(raw)) {
    if (!PLUGIN_ID_RE.test(pluginId) || !isRecord(data)) continue;
    out[pluginId] =
      storageBytes(data as PluginStorageData) <= MAX_PLUGIN_STORAGE_BYTES
        ? (data as PluginStorageData)
        : {};
  }
  return out;
}

/* ---------------- plugin object properties ---------------- */

/**
 * Normalize the identity fields of a type:'plugin' object on import.
 * Missing/invalid identity degrades to pluginId 'unknown' (the card stays
 * readable) instead of dropping the object.
 */
export function normalizePluginObjectProps(
  properties: Record<string, unknown>,
  warnings?: string[],
  label = 'plugin object',
): void {
  const pluginId = properties.pluginId;
  if (typeof pluginId !== 'string' || !PLUGIN_ID_RE.test(pluginId)) {
    warnings?.push(`${label} had a missing/invalid pluginId; labeled "unknown" (content preserved).`);
    properties.pluginId = 'unknown';
  }
  const pluginType = properties.pluginType;
  if (typeof pluginType !== 'string' || !REG_ID_RE.test(pluginType)) {
    warnings?.push(`${label} had a missing/invalid pluginType; labeled "card".`);
    properties.pluginType = 'card';
  }
  if (properties.pluginTitle !== undefined) {
    properties.pluginTitle =
      typeof properties.pluginTitle === 'string'
        ? properties.pluginTitle.slice(0, 80)
        : undefined;
    if (!properties.pluginTitle) delete properties.pluginTitle;
  }
  if (properties.pluginIcon !== undefined) {
    properties.pluginIcon = cleanPluginIcon(properties.pluginIcon);
  }
}

/* ---------------- postMessage protocol ---------------- */

export type PluginSandboxMessage =
  | { kind: 'ves-plugin-ready'; nonce: string }
  | {
      kind: 'ves-plugin-log';
      nonce: string;
      runId: string;
      level: 'log' | 'warn' | 'error';
      text: string;
    }
  | {
      kind: 'ves-plugin-request';
      nonce: string;
      runId: string;
      requestId: string;
      method: string;
      args: unknown;
    }
  | {
      kind: 'ves-plugin-registered';
      nonce: string;
      runId: string;
      tools: unknown;
      objectTypes: unknown;
    }
  | {
      kind: 'ves-plugin-done';
      nonce: string;
      runId: string;
      ok: boolean;
      error?: string;
      resultText?: string;
    };

/** Strict shape validation; null = ignore silently. Host also checks source. */
export function validatePluginMessage(
  raw: unknown,
  expectedNonce: string,
  expectedRunId?: string,
): PluginSandboxMessage | null {
  if (!isRecord(raw) || raw.nonce !== expectedNonce) return null;
  const runOk =
    typeof raw.runId === 'string' &&
    raw.runId.length <= 128 &&
    (expectedRunId === undefined || raw.runId === expectedRunId);
  switch (raw.kind) {
    case 'ves-plugin-ready':
      return { kind: 'ves-plugin-ready', nonce: expectedNonce };
    case 'ves-plugin-log': {
      if (!runOk) return null;
      if (raw.level !== 'log' && raw.level !== 'warn' && raw.level !== 'error') return null;
      if (typeof raw.text !== 'string') return null;
      return {
        kind: 'ves-plugin-log',
        nonce: expectedNonce,
        runId: raw.runId as string,
        level: raw.level,
        text: raw.text.slice(0, MAX_LOG_TEXT_LENGTH),
      };
    }
    case 'ves-plugin-request': {
      if (!runOk) return null;
      if (typeof raw.requestId !== 'string' || raw.requestId.length > 128) return null;
      if (typeof raw.method !== 'string' || !PLUGIN_METHOD_SET.has(raw.method)) return null;
      return {
        kind: 'ves-plugin-request',
        nonce: expectedNonce,
        runId: raw.runId as string,
        requestId: raw.requestId,
        method: raw.method,
        args: raw.args,
      };
    }
    case 'ves-plugin-registered': {
      if (!runOk) return null;
      return {
        kind: 'ves-plugin-registered',
        nonce: expectedNonce,
        runId: raw.runId as string,
        tools: raw.tools,
        objectTypes: raw.objectTypes,
      };
    }
    case 'ves-plugin-done': {
      if (!runOk || typeof raw.ok !== 'boolean') return null;
      return {
        kind: 'ves-plugin-done',
        nonce: expectedNonce,
        runId: raw.runId as string,
        ok: raw.ok,
        ...(typeof raw.error === 'string'
          ? { error: raw.error.slice(0, MAX_LOG_TEXT_LENGTH) }
          : {}),
        ...(typeof raw.resultText === 'string'
          ? { resultText: raw.resultText.slice(0, MAX_LOG_TEXT_LENGTH) }
          : {}),
      };
    }
    default:
      return null;
  }
}

export interface PluginInvokeContext {
  toolId: string;
  selection: string[];
  pageId: string;
}

export function makePluginRegisterMessage(nonce: string, runId: string, code: string) {
  return { kind: 'ves-plugin-register' as const, nonce, runId, code };
}

export function makePluginInvokeMessage(
  nonce: string,
  runId: string,
  code: string,
  context: PluginInvokeContext,
) {
  return { kind: 'ves-plugin-invoke' as const, nonce, runId, code, context };
}

export function makePluginResponseMessage(
  nonce: string,
  runId: string,
  requestId: string,
  ok: boolean,
  value: unknown,
) {
  return ok
    ? { kind: 'ves-plugin-response' as const, nonce, runId, requestId, ok: true as const, result: value }
    : {
        kind: 'ves-plugin-response' as const,
        nonce,
        runId,
        requestId,
        ok: false as const,
        error: String(value).slice(0, MAX_LOG_TEXT_LENGTH),
      };
}

/**
 * The plugin sandbox document — same isolation as the Code Studio frame
 * (opaque origin + strict CSP). Exposes `plugin` (registration, storage,
 * logging, identity) and a permission-gated `studio` RPC stub. The host
 * enforces permissions; the stub itself grants nothing.
 */
export function buildPluginSandboxSrcdoc(nonce: string, pluginId: string): string {
  const bootstrap = `
(() => {
  'use strict';
  const NONCE = ${JSON.stringify(nonce)};
  const PLUGIN_ID = ${JSON.stringify(pluginId)};
  let seq = 0;
  const pending = new Map();
  let currentRunId = null;
  let tools = [];
  let objectTypes = [];
  let toolHandlers = new Map();
  let fallbackHandler = null;

  const post = (msg) => { try { parent.postMessage(msg, '*'); } catch (e) { /* host gone */ } };
  function formatValue(v) {
    if (typeof v === 'string') return v;
    if (v instanceof Error) return v.message;
    try {
      const s = JSON.stringify(v);
      return s === undefined ? String(v) : s;
    } catch (e) { return String(v); }
  }
  function log(level, args) {
    if (!currentRunId) return;
    post({
      kind: 'ves-plugin-log', nonce: NONCE, runId: currentRunId, level,
      text: args.map(formatValue).join(' ').slice(0, ${MAX_LOG_TEXT_LENGTH}),
    });
  }
  function request(method, args) {
    return new Promise((resolve, reject) => {
      const requestId = 'req-' + (++seq);
      pending.set(requestId, { resolve, reject });
      try {
        post({ kind: 'ves-plugin-request', nonce: NONCE, runId: currentRunId, requestId, method, args });
      } catch (e) {
        pending.delete(requestId);
        reject(new Error('plugin API arguments must be plain data (no functions).'));
      }
    });
  }

  const studio = {
    version: ${PLUGIN_API_VERSION},
    log: (...args) => log('log', args),
    warn: (...args) => log('warn', args),
    error: (...args) => log('error', args),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.max(0, Math.min(2000, Number(ms) || 0)))),
    objects: {
      list: (opts) => request('objects.list', [opts === undefined ? null : opts]),
      get: (id) => request('objects.get', [id]),
      create: (spec) => request('objects.create', spec),
      update: (id, patch) => request('objects.update', [id, patch]),
      remove: (id) => request('objects.remove', [id]),
    },
    page: { current: () => request('page.current', []) },
    pages: {
      list: () => request('pages.list', []),
      rename: (pageId, name) => request('pages.rename', [pageId, name]),
    },
    selection: () => request('selection', []),
    animate: (id, preset, options) => request('animate', [id, preset, options === undefined ? null : options]),
  };

  const plugin = {
    id: PLUGIN_ID,
    version: ${PLUGIN_API_VERSION},
    log: (...args) => log('log', args),
    warn: (...args) => log('warn', args),
    error: (...args) => log('error', args),
    registerTool(spec) {
      if (!spec || typeof spec !== 'object') throw new Error('registerTool expects {id, title, icon, run}.');
      tools.push({ id: spec.id, title: spec.title, icon: spec.icon });
      if (typeof spec.run === 'function') toolHandlers.set(spec.id, spec.run);
    },
    registerObjectType(spec) {
      if (!spec || typeof spec !== 'object') throw new Error('registerObjectType expects {id, title, icon, defaults}.');
      objectTypes.push({ id: spec.id, title: spec.title, icon: spec.icon, defaults: spec.defaults });
    },
    onTool(handler) {
      if (typeof handler !== 'function') throw new Error('onTool expects a function.');
      fallbackHandler = handler;
    },
    storage: {
      get: (key) => request('storage.get', [key]),
      set: (key, value) => request('storage.set', [key, value]),
      remove: (key) => request('storage.remove', [key]),
    },
  };
  console.log = (...args) => log('log', args);
  console.info = (...args) => log('log', args);
  console.warn = (...args) => log('warn', args);
  console.error = (...args) => log('error', args);

  async function runEntry(code) {
    tools = []; objectTypes = []; toolHandlers = new Map(); fallbackHandler = null;
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction('plugin', 'studio', '"use strict";\\n' + code);
    await fn(plugin, studio);
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== parent) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.nonce !== NONCE) return;
    if (data.kind === 'ves-plugin-response') {
      const entry = pending.get(data.requestId);
      if (!entry) return;
      pending.delete(data.requestId);
      if (data.ok) entry.resolve(data.result);
      else entry.reject(new Error(String(data.error || 'plugin API error')));
      return;
    }
    if (typeof data.code !== 'string') return;
    if (data.kind === 'ves-plugin-register') {
      currentRunId = data.runId;
      try {
        await runEntry(data.code);
        post({ kind: 'ves-plugin-registered', nonce: NONCE, runId: currentRunId, tools, objectTypes });
      } catch (err) {
        post({
          kind: 'ves-plugin-done', nonce: NONCE, runId: currentRunId, ok: false,
          error: (err && err.message ? String(err.message) : String(err)).slice(0, ${MAX_LOG_TEXT_LENGTH}),
        });
      } finally {
        currentRunId = null;
        pending.clear();
      }
      return;
    }
    if (data.kind === 'ves-plugin-invoke') {
      currentRunId = data.runId;
      const context = data.context || {};
      try {
        await runEntry(data.code);
        const handler = toolHandlers.get(context.toolId) || fallbackHandler;
        if (!handler) {
          throw new Error('No handler registered for tool "' + String(context.toolId) + '". Register it with plugin.registerTool({id, title, icon, run}) or plugin.onTool(fn).');
        }
        const result = await handler({
          toolId: context.toolId,
          selection: Array.isArray(context.selection) ? context.selection : [],
          pageId: context.pageId,
        });
        post({
          kind: 'ves-plugin-done', nonce: NONCE, runId: currentRunId, ok: true,
          resultText: result === undefined ? undefined : formatValue(result).slice(0, ${MAX_LOG_TEXT_LENGTH}),
        });
      } catch (err) {
        post({
          kind: 'ves-plugin-done', nonce: NONCE, runId: currentRunId, ok: false,
          error: (err && err.message ? String(err.message) : String(err)).slice(0, ${MAX_LOG_TEXT_LENGTH}),
        });
      } finally {
        currentRunId = null;
        pending.clear();
      }
    }
  });

  post({ kind: 'ves-plugin-ready', nonce: NONCE });
})();
`;
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="',
    "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; ",
    "connect-src 'none'; img-src 'none'; media-src 'none'; font-src 'none'; ",
    "style-src 'unsafe-inline'; object-src 'none'; frame-src 'none'; ",
    "worker-src 'none'; base-uri 'none'; form-action 'none'",
    '"></head><body><script>',
    bootstrap,
    '</' + 'script></body></html>',
  ].join('');
}

/* ---------------- built-in example plugins ---------------- */

export const EXAMPLE_PLUGINS: PluginManifest[] = [
  {
    kind: PLUGIN_KIND,
    manifestVersion: 1,
    id: 'pyramid-builder',
    name: 'Pyramid Builder',
    version: '1.0.0',
    author: 'Visual Explanation Studio',
    description: 'One-click pyramid of labeled blocks on the current page.',
    permissions: ['objects:write', 'animate', 'log'],
    entry: [
      '// Pyramid Builder — a tool plugin. Top level only registers;',
      '// the run handler executes in a fresh sandbox on each click.',
      'plugin.registerTool({',
      "  id: 'build-pyramid',",
      "  title: 'Build pyramid',",
      "  icon: '🔺',",
      '  async run(ctx) {',
      '    const levels = [',
      "      ['Wisdom', '#7c5cff', 200],",
      "      ['Knowledge', '#4f6df5', 320],",
      "      ['Information', '#0ea47a', 440],",
      "      ['Data', '#f59e0b', 560],",
      '    ];',
      '    let top = null;',
      '    for (let i = 0; i < levels.length; i++) {',
      '      const [label, fill, width] = levels[i];',
      '      const block = await studio.objects.create({',
      "        type: 'shape', text: label, fill, color: '#ffffff', fontSize: 20,",
      '        x: 430 - width / 2, y: 110 + i * 118, width, height: 104,',
      '      });',
      '      if (i === 0) top = block;',
      '    }',
      "    if (top) await studio.animate(top.id, 'pop');",
      "    plugin.log('🔺 Pyramid built — one undo removes it all.');",
      '  },',
      '});',
    ].join('\n'),
  },
  {
    kind: PLUGIN_KIND,
    manifestVersion: 1,
    id: 'sticky-note-pro',
    name: 'Sticky Note Pro',
    version: '1.0.0',
    author: 'Visual Explanation Studio',
    description: 'A custom sticky-note object type plus a tool that drops one on the page.',
    permissions: ['objects:write', 'log'],
    entry: [
      '// Sticky Note Pro — registers a custom object type.',
      '// The host renders the card; plugins never supply DOM/HTML.',
      'plugin.registerObjectType({',
      "  id: 'sticky',",
      "  title: 'Sticky Note',",
      "  icon: '🟨',",
      '  defaults: {',
      "    text: 'Write it, stick it, ship it.',",
      "    fill: '#ffe066', color: '#3a2f10', fontSize: 17, width: 210, height: 190,",
      '  },',
      '});',
      'plugin.registerTool({',
      "  id: 'add-sticky',",
      "  title: 'Add sticky note',",
      "  icon: '🟨',",
      '  async run() {',
      '    await studio.objects.create({',
      "      type: 'plugin', pluginType: 'sticky',",
      "      text: 'New sticky — edit me in the inspector.',",
      '      x: 160 + Math.round(Math.random() * 240),',
      '      y: 160 + Math.round(Math.random() * 160),',
      '    });',
      "    plugin.log('🟨 Sticky added.');",
      '  },',
      '});',
    ].join('\n'),
  },
  {
    kind: PLUGIN_KIND,
    manifestVersion: 1,
    id: 'project-stats',
    name: 'Project Stats',
    version: '1.0.0',
    author: 'Visual Explanation Studio',
    description: 'Counts pages/objects, remembers how often it ran, and leaves a summary note.',
    permissions: ['objects:read', 'objects:write', 'pages:read', 'storage', 'log'],
    entry: [
      '// Project Stats — read + write + storage, all permission-gated.',
      'plugin.registerTool({',
      "  id: 'summarize',",
      "  title: 'Summarize project',",
      "  icon: '📊',",
      '  async run() {',
      '    const pages = await studio.pages.list();',
      '    const all = await studio.objects.list({ all: true });',
      '    const byType = {};',
      '    for (const o of all) byType[o.type] = (byType[o.type] || 0) + 1;',
      "    const runs = (await plugin.storage.get('runs')) || 0;",
      "    await plugin.storage.set('runs', runs + 1);",
      '    const lines = Object.entries(byType)',
      "      .sort((a, b) => b[1] - a[1])",
      "      .map(([t, n]) => '- ' + t + ': ' + n);",
      '    await studio.objects.create({',
      "      type: 'note', x: 120, y: 120, width: 300, height: 240,",
      "      text: '## 📊 Project stats\\n\\n' +",
      "        '- Pages: ' + pages.length + '\\n' +",
      "        '- Objects: ' + all.length + '\\n' +",
      "        lines.join('\\n') + '\\n\\n' +",
      "        '_Stats run #' + (runs + 1) + ' (remembered via plugin.storage)._'",
      '    });',
      "    plugin.log('📊', pages.length, 'pages,', all.length, 'objects. Run #' + (runs + 1));",
      '  },',
      '});',
    ].join('\n'),
  },
  {
    kind: PLUGIN_KIND,
    manifestVersion: 1,
    id: 'mind-map-builder',
    name: 'Mind Map Builder',
    version: '1.0.0',
    author: 'Visual Explanation Studio',
    description: 'Central topic with branch nodes arranged radially — edit the list in the source.',
    permissions: ['objects:write', 'animate', 'log'],
    entry: [
      '// Mind Map Builder — edit TOPIC and BRANCHES, reinstall, click.',
      '// Note: the plugin API cannot create connections (yet), so the',
      '// branches are arranged radially around the topic. Want arrows?',
      '// Select a branch, use Connect in the inspector, click the topic.',
      "const TOPIC = 'How the Internet Works';",
      'const BRANCHES = [',
      "  ['DNS', 'names become addresses'],",
      "  ['TCP/IP', 'packets find their way'],",
      "  ['HTTP', 'requests and responses'],",
      "  ['TLS', 'encryption and trust'],",
      "  ['Browsers', 'rendering the page'],",
      "  ['Servers', 'answering requests'],",
      '];',
      "const COLORS = ['#7c5cff', '#4f6df5', '#0ea47a', '#f59e0b', '#ec4899', '#06b6d4'];",
      'plugin.registerTool({',
      "  id: 'build-mind-map',",
      "  title: 'Build mind map',",
      "  icon: '🧠',",
      '  async run() {',
      '    const cx = 560;',
      '    const cy = 380;',
      '    const center = await studio.objects.create({',
      "      type: 'shape', shape: 'circle', text: '🧠 ' + TOPIC,",
      "      fill: '#2a2e45', color: '#f4f4f8', fontSize: 22,",
      '      x: cx - 130, y: cy - 130, width: 260, height: 260,',
      '    });',
      '    for (let i = 0; i < BRANCHES.length; i++) {',
      '      const angle = (i / BRANCHES.length) * Math.PI * 2 - Math.PI / 2;',
      '      const bx = cx + Math.cos(angle) * 440;',
      '      const by = cy + Math.sin(angle) * 300;',
      '      await studio.objects.create({',
      "        type: 'shape',",
      "        text: BRANCHES[i][0] + '\\n' + BRANCHES[i][1],",
      "        fill: COLORS[i % COLORS.length], color: '#ffffff', fontSize: 17,",
      '        x: Math.round(bx - 100), y: Math.round(by - 42), width: 200, height: 84,',
      '      });',
      '    }',
      "    await studio.animate(center.id, 'pop');",
      "    plugin.log('🧠 Mind map built:', BRANCHES.length, 'branches around \"' + TOPIC + '\".');",
      '  },',
      '});',
    ].join('\n'),
  },
  {
    kind: PLUGIN_KIND,
    manifestVersion: 1,
    id: 'color-palette',
    name: 'Color Palette',
    version: '1.0.0',
    author: 'Visual Explanation Studio',
    description: 'Generates a harmonious five-swatch palette; each click cycles hue and scheme.',
    permissions: ['objects:write', 'storage', 'log'],
    entry: [
      '// Color Palette — a custom swatch type plus a generator tool.',
      '// Each click cycles to the next base hue + harmony scheme,',
      '// remembered across clicks via plugin.storage.',
      'const BASE_HUES = [262, 210, 160, 24, 340, 190];',
      'const SCHEMES = [',
      "  ['Analogous', [-40, -20, 0, 20, 40]],",
      "  ['Triadic', [0, 120, 240, 120, 240]],",
      "  ['Monochrome', [0, 0, 0, 0, 0]],",
      "  ['Split-complementary', [0, 30, 150, 180, 210]],",
      '];',
      'function hslToHex(h, s, l) {',
      '  h = ((h % 360) + 360) % 360;',
      '  const c = (1 - Math.abs(2 * l - 1)) * s;',
      '  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));',
      '  const m = l - c / 2;',
      '  const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]',
      '    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];',
      "  return '#' + rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');",
      '}',
      'plugin.registerObjectType({',
      "  id: 'swatch',",
      "  title: 'Color Swatch',",
      "  icon: '🎨',",
      '  defaults: {',
      "    text: '🎨 Swatch\\n#7c5cff',",
      "    fill: '#7c5cff', color: '#ffffff', fontSize: 16, width: 150, height: 190,",
      '  },',
      '});',
      'plugin.registerTool({',
      "  id: 'generate-palette',",
      "  title: 'Generate palette',",
      "  icon: '🎨',",
      '  async run() {',
      "    const raw = await plugin.storage.get('paletteStep');",
      "    const step = typeof raw === 'number' && raw >= 0 ? Math.floor(raw) : 0;",
      "    await plugin.storage.set('paletteStep', step + 1);",
      '    const baseHue = BASE_HUES[step % BASE_HUES.length];',
      '    const scheme = SCHEMES[step % SCHEMES.length];',
      '    const schemeName = scheme[0];',
      '    const offsets = scheme[1];',
      "    const lightness = schemeName === 'Monochrome'",
      '      ? [30, 42, 54, 66, 78]',
      '      : [42, 54, 62, 54, 42];',
      '    await studio.objects.create({',
      "      type: 'text', x: 120, y: 84, width: 640, height: 44, fontSize: 24,",
      "      text: '🎨 Palette #' + (step + 1) + ' — ' + schemeName + ', base hue ' + baseHue + '°',",
      '    });',
      '    for (let i = 0; i < offsets.length; i++) {',
      '      const hue = ((baseHue + offsets[i]) % 360 + 360) % 360;',
      '      const light = lightness[i];',
      '      const hex = hslToHex(hue, 0.7, light / 100);',
      '      await studio.objects.create({',
      "        type: 'plugin', pluginType: 'swatch',",
      "        text: hex + '\\nhsl(' + hue + ', 70%, ' + light + '%)',",
      '        fill: hex,',
      "        color: light > 60 ? '#23233a' : '#ffffff',",
      '        x: 120 + i * 166, y: 150, width: 150, height: 190,',
      '      });',
      '    }',
      "    plugin.log('🎨 Palette #' + (step + 1) + ':', schemeName, 'from hue', baseHue + '°. Click again for the next.');",
      '  },',
      '});',
    ].join('\n'),
  },
  {
    kind: PLUGIN_KIND,
    manifestVersion: 1,
    id: 'task-board',
    name: 'Task Board',
    version: '1.0.0',
    author: 'Visual Explanation Studio',
    description: 'A checklist board card, plus a tool that turns selected notes into checklists.',
    permissions: ['objects:read', 'objects:write', 'log'],
    entry: [
      '// Task Board — a custom board type with a checklist, plus a',
      '// selection tool. Tick items by editing ☐ to ☑ in the inspector.',
      'plugin.registerObjectType({',
      "  id: 'board',",
      "  title: 'Task Board',",
      "  icon: '🗂️',",
      '  defaults: {',
      "    text: '🗂️ Sprint board\\n\\nTo do\\n☐ Sketch the idea\\n☐ Build a first draft\\n\\nDoing\\n☐ Polish the details\\n\\nDone\\n☑ Decide the topic',",
      "    fill: '#232946', color: '#eef0ff', fontSize: 16, width: 320, height: 320,",
      '  },',
      '});',
      'plugin.registerTool({',
      "  id: 'add-task-board',",
      "  title: 'Add task board',",
      "  icon: '🗂️',",
      '  async run() {',
      '    await studio.objects.create({',
      "      type: 'plugin', pluginType: 'board',",
      '      x: 140 + Math.round(Math.random() * 200),',
      '      y: 120 + Math.round(Math.random() * 120),',
      '    });',
      "    plugin.log('🗂️ Task board added — edit its text to make it yours.');",
      '  },',
      '});',
      'plugin.registerTool({',
      "  id: 'notes-to-checklist',",
      "  title: 'Selected notes → checklist',",
      "  icon: '☑',",
      '  async run(ctx) {',
      '    if (!ctx.selection.length) {',
      "      plugin.warn('☑ Select one or more notes first, then run this tool.');",
      '      return;',
      '    }',
      '    let converted = 0;',
      '    let skipped = 0;',
      '    for (const id of ctx.selection) {',
      '      let obj;',
      '      try { obj = await studio.objects.get(id); } catch (e) { skipped++; continue; }',
      '      if (!obj || obj.locked || !obj.text) { skipped++; continue; }',
      "      const lines = obj.text.split('\\n').map((raw) => {",
      '        const line = raw.trim();',
      "        if (!line || line.startsWith('#') || line.startsWith('☐')",
      "            || line.startsWith('☑') || line.startsWith('- [')) return raw;",
      "        return '☐ ' + line.replace(/^- /, '');",
      '      });',
      "      const next = lines.join('\\n');",
      '      if (next === obj.text) { skipped++; continue; }',
      '      await studio.objects.update(id, { text: next });',
      '      converted++;',
      '    }',
      "    plugin.log('☑ Checklist conversion:', converted, 'converted,', skipped, 'skipped (locked, empty, or already a checklist).');",
      '  },',
      '});',
    ].join('\n'),
  },
  {
    kind: PLUGIN_KIND,
    manifestVersion: 1,
    id: 'idea-dice',
    name: 'Idea Dice',
    version: '1.0.0',
    author: 'Visual Explanation Studio',
    description: 'Rolls a random explain-it-as prompt card and counts your rolls.',
    permissions: ['objects:write', 'animate', 'storage', 'log'],
    entry: [
      '// Idea Dice — a random creative prompt per click. Edit the',
      '// lists to taste; plugin.storage counts rolls and avoids',
      '// serving the exact same combo twice in a row.',
      'const TOPICS = [',
      "  'how DNS works', 'quantum tunnelling', 'why the sky is blue',",
      "  'how vaccines train immunity', 'compound interest',",
      "  'how GPS knows where you are', 'why we dream', 'how Wi-Fi shares the air',",
      '];',
      'const FORMATS = [',
      "  'a cooking show', 'a heist movie', 'a weather forecast',",
      "  'a sports commentary', 'a detective story', 'a board game',",
      "  'a travel guide', 'a nature documentary',",
      '];',
      'const TWISTS = [',
      "  'every step must rhyme', 'the villain is entropy',",
      "  'nobody may use the letter E', 'it all happens in 60 seconds',",
      "  'the audience votes at each fork', 'scale everything up 1000x',",
      "  'tell it backwards', 'a child keeps asking \"why?\"',",
      '];',
      "const COLORS = ['#f7d774', '#a7f3d0', '#bfdbfe', '#fbcfe8', '#ddd6fe'];",
      'const pick = (list) => list[Math.floor(Math.random() * list.length)];',
      'function rollCombo() { return [pick(TOPICS), pick(FORMATS), pick(TWISTS)]; }',
      'plugin.registerTool({',
      "  id: 'roll-idea-dice',",
      "  title: 'Roll idea dice',",
      "  icon: '🎲',",
      '  async run() {',
      "    const rawRolls = await plugin.storage.get('rolls');",
      "    const rolls = typeof rawRolls === 'number' && rawRolls >= 0 ? Math.floor(rawRolls) : 0;",
      "    const last = await plugin.storage.get('lastCombo');",
      '    let combo = rollCombo();',
      "    if (combo.join('|') === last) combo = rollCombo();",
      "    await plugin.storage.set('rolls', rolls + 1);",
      "    await plugin.storage.set('lastCombo', combo.join('|'));",
      '    const card = await studio.objects.create({',
      "      type: 'note', width: 340, height: 230, fontSize: 17,",
      '      x: 160 + Math.round(Math.random() * 260),',
      '      y: 150 + Math.round(Math.random() * 180),',
      '      fill: COLORS[rolls % COLORS.length],',
      "      color: '#2b2340',",
      "      text: '## 🎲 Idea dice — roll #' + (rolls + 1) + '\\n\\n' +",
      "        '**Explain** ' + combo[0] + '\\n' +",
      "        '**as** ' + combo[1] + '\\n' +",
      "        '**but** ' + combo[2] + '\\n\\n' +",
      "        '_Roll again for a new combo._',",
      '    });',
      "    await studio.animate(card.id, 'pop');",
      "    plugin.log('🎲 Roll #' + (rolls + 1) + ':', combo.join(' / '));",
      '  },',
      '});',
    ].join('\n'),
  },
];
