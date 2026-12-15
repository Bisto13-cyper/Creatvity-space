import { useCallback, useEffect, useRef, useState } from 'react';
import type { ObjectAnimation, ObjectKeyframes, Project } from './types';
import { cloneProject, uid } from './project';
import {
  CODE_RUN_TIMEOUT_MS,
  MAX_API_CALLS_PER_RUN,
  MAX_CODE_LENGTH,
  MAX_LOG_ENTRIES_PER_RUN,
  MAX_MUTATIONS_PER_RUN,
  applyCodeMutation,
  applyCodeMutationOp,
  buildSandboxSrcdoc,
  findObject,
  makeHostResponseMessage,
  makeHostRunMessage,
  snapshotObject,
  snapshotPage,
  validateAnimateRequest,
  validateSandboxMessage,
  type CodeMutationOp,
} from './code';

export interface CodeConsoleEntry {
  id: string;
  at: number;
  level: 'log' | 'warn' | 'error' | 'system';
  text: string;
}

export interface CodeRunRequest {
  code: string;
  /** Human label for console/toast, e.g. "Project script" or "📦 Packets". */
  label: string;
  /** Object the script is attached to (studio.self), if any. */
  selfId?: string | null;
  /** Page the script considers current (creates land here by default). */
  pageId: string;
  selectionIds: string[];
}

export interface CodeRunOutcome {
  ok: boolean;
  error?: string;
  created: number;
  updated: number;
  removed: number;
  renamed: number;
  discarded: number;
}

interface RunnerOptions {
  getProject: () => Project;
  /** Commit a whole project as one undo step (store.commit). */
  commit: (next: Project) => void;
  /** Play a one-off animation on an object (editor and/or presentation). */
  onAnimate: (id: string, pageId: string, animation: ObjectAnimation | ObjectKeyframes) => void;
  /** Surface a short message outside the console (presentation toast). */
  onToast?: (text: string, level: 'log' | 'warn' | 'error') => void;
}

const CONSOLE_LIMIT = 200;

/**
 * Host side of the Code Studio sandbox.
 *
 * Each run creates a fresh hidden iframe with sandbox="allow-scripts"
 * (NO allow-same-origin → opaque origin) and a CSP-locked srcdoc from
 * buildSandboxSrcdoc(). The script can only postMessage; this hook checks
 * event.source is exactly that frame, validates every message shape, caps
 * API calls / mutations / log output, and destroys the frame on timeout,
 * Stop, error, or completion — so an infinite loop cannot wedge the app.
 *
 * Mutations apply to a working copy while the script runs (so reads see
 * its own writes) and are replayed onto the latest project and committed
 * as ONE undo step only on success. On error/timeout/Stop they are
 * discarded and the console says so.
 */
export function useCodeRunner(options: RunnerOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [consoleEntries, setConsoleEntries] = useState<CodeConsoleEntry[]>([]);
  const [runningLabel, setRunningLabel] = useState<string | null>(null);
  const busyRef = useRef(false);
  const stopRef = useRef<(() => void) | null>(null);

  const log = useCallback((level: CodeConsoleEntry['level'], text: string) => {
    setConsoleEntries((cur) => [
      ...cur.slice(-(CONSOLE_LIMIT - 1)),
      { id: uid('log'), at: Date.now(), level, text },
    ]);
  }, []);

  const clearConsole = useCallback(() => setConsoleEntries([]), []);

  const stop = useCallback(() => stopRef.current?.(), []);

  // Never leave a sandbox frame running after unmount.
  useEffect(() => () => stopRef.current?.(), []);

  const runCode = useCallback(
    async (request: CodeRunRequest): Promise<CodeRunOutcome> => {
      const empty: CodeRunOutcome = {
        ok: false, created: 0, updated: 0, removed: 0, renamed: 0, discarded: 0,
      };
      if (busyRef.current) {
        log('warn', `⏳ A script is already running — “${request.label}” was skipped.`);
        optionsRef.current.onToast?.('A script is already running.', 'warn');
        return { ...empty, error: 'Another script is already running.' };
      }
      const code = request.code ?? '';
      if (!code.trim()) {
        log('warn', `Nothing to run in “${request.label}” yet — write some JavaScript first.`);
        return { ...empty, error: 'Empty script.' };
      }
      if (code.length > MAX_CODE_LENGTH) {
        const error = `Script is ${code.length.toLocaleString()} chars; the limit is ${MAX_CODE_LENGTH.toLocaleString()}.`;
        log('error', `⛔ ${request.label}: ${error}`);
        return { ...empty, error };
      }

      busyRef.current = true;
      setRunningLabel(request.label);
      log('system', `▶ Running “${request.label}” in the sandbox…`);

      const baseProject = cloneProject(optionsRef.current.getProject());
      let working = cloneProject(baseProject);
      const ops: CodeMutationOp[] = [];
      let apiCalls = 0;
      let logCount = 0;
      let logCapped = false;

      const outcome = await new Promise<{ ok: boolean; error?: string; resultText?: string }>(
        (resolve) => {
          const nonce =
            typeof crypto !== 'undefined' && 'randomUUID' in crypto
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
          const runId = uid('run');
          const iframe = document.createElement('iframe');
          iframe.setAttribute('sandbox', 'allow-scripts');
          iframe.setAttribute('aria-hidden', 'true');
          iframe.title = 'Code Studio sandbox';
          iframe.style.display = 'none';
          iframe.srcdoc = buildSandboxSrcdoc(nonce);

          let settled = false;
          const finish = (result: { ok: boolean; error?: string; resultText?: string }) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            window.removeEventListener('message', onMessage);
            iframe.remove();
            if (stopRef.current === stopRun) stopRef.current = null;
            resolve(result);
          };
          const stopRun = () =>
            finish({ ok: false, error: 'Stopped by you. The sandbox was destroyed.' });
          stopRef.current = stopRun;
          const timer = window.setTimeout(
            () =>
              finish({
                ok: false,
                error: `Timed out after ${CODE_RUN_TIMEOUT_MS / 1000}s (infinite loop?) — the sandbox was destroyed.`,
              }),
            CODE_RUN_TIMEOUT_MS,
          );

          const respond = (requestId: string, ok: boolean, value: unknown) => {
            try {
              iframe.contentWindow?.postMessage(
                makeHostResponseMessage(nonce, runId, requestId, ok, value),
                '*',
              );
            } catch {
              /* frame already gone */
            }
          };

          const handleRequest = (method: string, args: unknown): unknown => {
            apiCalls += 1;
            if (apiCalls > MAX_API_CALLS_PER_RUN) {
              throw new Error(
                `Too many studio API calls (max ${MAX_API_CALLS_PER_RUN} per run).`,
              );
            }
            switch (method) {
              case 'objects.list': {
                const opts = Array.isArray(args) ? args[0] : null;
                const pageId =
                  typeof opts === 'string'
                    ? opts
                    : opts && typeof opts === 'object' && typeof (opts as { pageId?: unknown }).pageId === 'string'
                      ? ((opts as { pageId: string }).pageId)
                      : opts && typeof opts === 'object' && (opts as { all?: unknown }).all === true
                        ? null
                        : request.pageId;
                if (pageId === null) {
                  return working.pages.flatMap((p) =>
                    p.objects.map((o) => snapshotObject(o, p.id)),
                  );
                }
                const page = working.pages.find((p) => p.id === pageId);
                if (!page) throw new Error(`No page with id "${pageId}".`);
                return page.objects.map((o) => snapshotObject(o, page.id));
              }
              case 'objects.get': {
                const id = Array.isArray(args) ? args[0] : undefined;
                if (typeof id !== 'string') throw new Error('objects.get expects an id string.');
                const found = findObject(working, id);
                return found ? snapshotObject(found.object, found.page.id) : null;
              }
              case 'objects.create':
              case 'objects.update':
              case 'objects.remove':
              case 'pages.rename': {
                if (ops.length >= MAX_MUTATIONS_PER_RUN) {
                  throw new Error(
                    `Too many changes in one run (max ${MAX_MUTATIONS_PER_RUN} mutations). Split the script up.`,
                  );
                }
                const applied = applyCodeMutation(
                  working,
                  { method, args } as Parameters<typeof applyCodeMutation>[1],
                  { currentPageId: request.pageId, makeId: (prefix) => uid(prefix) },
                );
                working = applied.project;
                ops.push(applied.op);
                return applied.result;
              }
              case 'page.current': {
                const page =
                  working.pages.find((p) => p.id === request.pageId) ?? working.pages[0];
                return snapshotPage(page, working);
              }
              case 'pages.list':
                return working.pages.map((pg) => snapshotPage(pg, working));
              case 'selection':
                return [...request.selectionIds];
              case 'animate': {
                const { id, pageId, animation } = validateAnimateRequest(working, args);
                optionsRef.current.onAnimate(id, pageId, animation);
                return { animated: id, preset: 'preset' in animation ? animation.preset : 'keyframes' };
              }
              default:
                throw new Error(`Unknown studio method "${method}".`);
            }
          };

          const onMessage = (event: MessageEvent) => {
            // Only the exact frame we created may talk to us.
            if (event.source !== iframe.contentWindow) return;
            const msg = validateSandboxMessage(event.data, nonce, runId);
            if (!msg) return;
            if (msg.kind === 'ves-ready') {
              const selfFound = request.selfId ? findObject(working, request.selfId) : null;
              const page =
                working.pages.find((p) => p.id === request.pageId) ?? working.pages[0];
              try {
                iframe.contentWindow?.postMessage(
                  makeHostRunMessage(nonce, runId, code, {
                    self: selfFound
                      ? snapshotObject(selfFound.object, selfFound.page.id)
                      : null,
                    page: snapshotPage(page, working),
                    selection: [...request.selectionIds],
                  }),
                  '*',
                );
              } catch {
                finish({ ok: false, error: 'Could not deliver the script to the sandbox.' });
              }
              return;
            }
            if (msg.kind === 'ves-log') {
              logCount += 1;
              if (logCount > MAX_LOG_ENTRIES_PER_RUN) {
                if (!logCapped) {
                  logCapped = true;
                  log('warn', `…console output capped at ${MAX_LOG_ENTRIES_PER_RUN} entries for this run.`);
                }
                return;
              }
              log(msg.level, msg.text);
              // During presentation the drawer is closed, so logs also
              // surface as a stage toast (App filters by presenting state).
              optionsRef.current.onToast?.(msg.text, msg.level);
              return;
            }
            if (msg.kind === 'ves-request') {
              try {
                respond(msg.requestId, true, handleRequest(msg.method, msg.args));
              } catch (err) {
                respond(
                  msg.requestId,
                  false,
                  err instanceof Error ? err.message : String(err),
                );
              }
              return;
            }
            if (msg.kind === 'ves-done') {
              finish({ ok: msg.ok, error: msg.error, resultText: msg.resultText });
            }
          };

          window.addEventListener('message', onMessage);
          document.body.appendChild(iframe);
        },
      );

      busyRef.current = false;
      setRunningLabel(null);

      const counts = { created: 0, updated: 0, removed: 0, renamed: 0 };
      if (!outcome.ok) {
        const error = outcome.error ?? 'Script failed.';
        log('error', `⛔ ${request.label}: ${error}`);
        if (ops.length > 0) {
          log(
            'warn',
            `↩ ${ops.length} change${ops.length === 1 ? '' : 's'} from this run discarded (scripts are transactional — fix the error and run again).`,
          );
        }
        optionsRef.current.onToast?.(`Script error: ${error}`, 'error');
        return { ...empty, error, discarded: ops.length };
      }

      if (outcome.resultText !== undefined) log('log', `↪ ${outcome.resultText}`);

      let skipped = 0;
      if (ops.length > 0) {
        const latest = optionsRef.current.getProject();
        if (latest.id !== baseProject.id) {
          log('warn', '↩ Project changed while the script ran; its changes were discarded.');
          return { ...empty, ok: true, discarded: ops.length };
        }
        let next = latest;
        for (const op of ops) {
          const applied = applyCodeMutationOp(next, op);
          if (!applied.applied) {
            skipped += 1;
            continue;
          }
          next = applied.project;
          if (op.kind === 'create') counts.created += 1;
          else if (op.kind === 'update') counts.updated += 1;
          else if (op.kind === 'remove') counts.removed += 1;
          else counts.renamed += 1;
        }
        if (counts.created + counts.updated + counts.removed + counts.renamed > 0) {
          optionsRef.current.commit(next);
        }
      }

      const parts: string[] = [];
      if (counts.created) parts.push(`created ${counts.created}`);
      if (counts.updated) parts.push(`updated ${counts.updated}`);
      if (counts.removed) parts.push(`removed ${counts.removed}`);
      if (counts.renamed) parts.push(`renamed ${counts.renamed} page${counts.renamed === 1 ? '' : 's'}`);
      log(
        'system',
        `✓ “${request.label}” finished${parts.length ? ` — ${parts.join(', ')} (one undo step)` : ' — no changes'}${
          skipped ? `; ${skipped} change${skipped === 1 ? '' : 's'} skipped (target gone/locked)` : ''
        }.`,
      );
      return { ok: true, ...counts, discarded: skipped };
    },
    [log],
  );

  return {
    consoleEntries,
    clearConsole,
    running: runningLabel !== null,
    runningLabel,
    runCode,
    stop,
  };
}
