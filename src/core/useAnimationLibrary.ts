/**
 * Animation clipboard + named library state (App-level, shared by the
 * timeline drawer and the inspector).
 *
 * Copy writes the ves-keyframes JSON to the system clipboard when the
 * browser permits it (so animations travel across projects/tabs) and
 * always keeps an internal copy as fallback. Paste prefers a valid
 * ves-keyframes payload found on the system clipboard, else the
 * internal one; anything else on the clipboard is ignored gracefully.
 *
 * The user library persists in localStorage (per browser, like
 * plugins/snapshots); built-in entries ship with the app and are never
 * stored.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_ANIMATIONS,
  MAX_LIBRARY_ENTRIES,
  MAX_LIBRARY_NAME,
  makeCopyPayload,
  makeLibraryEntryId,
  mergeLibraryEntries,
  normalizeLibraryEntries,
  parseCopyPayload,
  parseLibraryImport,
  serializeCopyPayload,
  serializeLibrary,
  type AnimationLibraryEntry,
  type KeyframesClipboardPayload,
} from './animationLibrary';
import { keyframeCount, presetToKeyframes } from './animation';
import type { KeyframeTrackName, ObjectKeyframes, StudioObject } from './types';

const LIBRARY_KEY = 'ves.animationLibrary.v1';

function loadUserEntries(): AnimationLibraryEntry[] {
  try {
    const raw = window.localStorage.getItem(LIBRARY_KEY);
    return raw ? normalizeLibraryEntries(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function objectLabel(object: StudioObject): string {
  const text = (object.properties.text ?? '').split('\n')[0].slice(0, 36);
  return text || object.type;
}

export interface AnimationClipboardApi {
  /** Internal clipboard payload (system clipboard may hold a newer one). */
  clipboard: KeyframesClipboardPayload | null;
  /** Copy an object's keyframes (or one track). Presets convert. */
  copyAnimation: (object: StudioObject, track?: KeyframeTrackName) => Promise<boolean>;
  /**
   * Resolve what a paste would apply: a valid system-clipboard payload
   * wins over the internal one. Null = nothing pasteable.
   */
  resolvePastePayload: () => Promise<KeyframesClipboardPayload | null>;
  /** Built-ins first, then the user's saved animations. */
  library: AnimationLibraryEntry[];
  saveToLibrary: (name: string, keyframes: ObjectKeyframes) => AnimationLibraryEntry | null;
  renameLibraryEntry: (id: string, name: string) => void;
  deleteLibraryEntry: (id: string) => void;
  exportLibrary: () => void;
  importLibraryFile: (file: File) => Promise<{ added: number; skipped: number } | null>;
}

export function useAnimationLibrary(
  notify: (text: string, level: 'log' | 'warn' | 'error') => void,
): AnimationClipboardApi {
  const [clipboard, setClipboard] = useState<KeyframesClipboardPayload | null>(null);
  const clipboardRef = useRef<KeyframesClipboardPayload | null>(null);
  const [userEntries, setUserEntries] = useState<AnimationLibraryEntry[]>(loadUserEntries);

  const persist = useCallback((entries: AnimationLibraryEntry[]) => {
    setUserEntries(entries);
    try {
      window.localStorage.setItem(
        LIBRARY_KEY,
        JSON.stringify(
          entries.map(({ id, name, keyframes, createdAt }) => ({
            id,
            name,
            keyframes,
            createdAt,
          })),
        ),
      );
    } catch {
      notify('Animation library could not be saved (browser storage full).', 'warn');
    }
  }, [notify]);

  const copyAnimation = useCallback(
    async (object: StudioObject, track?: KeyframeTrackName): Promise<boolean> => {
      let keyframes = object.properties.keyframes;
      let converted = false;
      if (keyframeCount(keyframes) === 0 && object.properties.animation && !track) {
        keyframes = presetToKeyframes(object.properties.animation) ?? undefined;
        converted = !!keyframes;
      }
      const payload = makeCopyPayload(keyframes, track, objectLabel(object));
      if (!payload) {
        notify(
          track
            ? `“${objectLabel(object)}” has no ${track} track to copy.`
            : `“${objectLabel(object)}” has no keyframed animation to copy.`,
          'warn',
        );
        return false;
      }
      clipboardRef.current = payload;
      setClipboard(payload);
      let systemOk = false;
      try {
        await navigator.clipboard.writeText(serializeCopyPayload(payload));
        systemOk = true;
      } catch {
        /* permission/focus — internal clipboard still works */
      }
      notify(
        `Copied ${track ? `${track} track` : 'animation'} from “${objectLabel(object)}”` +
          `${converted ? ' (preset converted to keyframes)' : ''}` +
          `${systemOk ? ' — also on the system clipboard.' : '.'}`,
        'log',
      );
      return true;
    },
    [notify],
  );

  const resolvePastePayload = useCallback(async (): Promise<KeyframesClipboardPayload | null> => {
    try {
      const text = await navigator.clipboard.readText();
      const payload = parseCopyPayload(text);
      if (payload) {
        // Adopt it as the internal clipboard too (cross-tab paste).
        clipboardRef.current = payload;
        setClipboard(payload);
        return payload;
      }
    } catch {
      /* read denied (permission/focus) — fall back to internal */
    }
    return clipboardRef.current;
  }, []);

  const saveToLibrary = useCallback(
    (name: string, keyframes: ObjectKeyframes): AnimationLibraryEntry | null => {
      const clean = name.trim().slice(0, MAX_LIBRARY_NAME);
      if (!clean || keyframeCount(keyframes) === 0) return null;
      if (userEntries.length >= MAX_LIBRARY_ENTRIES) {
        notify(`Animation library is full (${MAX_LIBRARY_ENTRIES} entries).`, 'warn');
        return null;
      }
      const entry: AnimationLibraryEntry = {
        id: makeLibraryEntryId(),
        name: clean,
        keyframes,
        createdAt: Date.now(),
      };
      persist([...userEntries, entry]);
      notify(`Saved “${clean}” to the animation library.`, 'log');
      return entry;
    },
    [userEntries, persist, notify],
  );

  const renameLibraryEntry = useCallback(
    (id: string, name: string) => {
      const clean = name.trim().slice(0, MAX_LIBRARY_NAME);
      if (!clean) return;
      persist(userEntries.map((e) => (e.id === id ? { ...e, name: clean } : e)));
    },
    [userEntries, persist],
  );

  const deleteLibraryEntry = useCallback(
    (id: string) => {
      persist(userEntries.filter((e) => e.id !== id));
    },
    [userEntries, persist],
  );

  const exportLibrary = useCallback(() => {
    const blob = new Blob([serializeLibrary(userEntries)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ves-animation-library.json';
    a.click();
    URL.revokeObjectURL(url);
    notify(`Exported ${userEntries.length} saved animation(s).`, 'log');
  }, [userEntries, notify]);

  const importLibraryFile = useCallback(
    async (file: File): Promise<{ added: number; skipped: number } | null> => {
      let imported: AnimationLibraryEntry[] | null = null;
      try {
        imported = parseLibraryImport(await file.text());
      } catch {
        imported = null;
      }
      if (!imported) {
        notify('That file is not a ves-animation-library export.', 'error');
        return null;
      }
      const merged = mergeLibraryEntries(userEntries, imported);
      persist(merged.entries);
      notify(
        `Imported ${merged.added} animation(s)` +
          (merged.skipped ? `, skipped ${merged.skipped} (library full).` : '.'),
        'log',
      );
      return { added: merged.added, skipped: merged.skipped };
    },
    [userEntries, persist, notify],
  );

  const library = useMemo(
    () => [...BUILTIN_ANIMATIONS, ...userEntries],
    [userEntries],
  );

  return {
    clipboard,
    copyAnimation,
    resolvePastePayload,
    library,
    saveToLibrary,
    renameLibraryEntry,
    deleteLibraryEntry,
    exportLibrary,
    importLibraryFile,
  };
}
