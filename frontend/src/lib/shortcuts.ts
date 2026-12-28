"use client";

import { useCallback, useEffect, useState } from "react";

export type ShortcutAction =
  | "playingMode"
  | "lyricsMode"
  | "visualizerMode"
  | "audioMode";

export type ShortcutMap = Record<ShortcutAction, string>;

export interface ShortcutMeta {
  id: ShortcutAction;
  label: string;
  description: string;
}

export const SHORTCUT_META: readonly ShortcutMeta[] = [
  {
    id: "playingMode",
    label: "Playing mode",
    description: "Cycle between Canvas, Cover, and Video. Hold Shift to go back.",
  },
  {
    id: "lyricsMode",
    label: "Lyrics mode",
    description: "Cycle between Poster, Word, Line, and Hide. Hold Shift to go back.",
  },
  {
    id: "visualizerMode",
    label: "Visualizer mode",
    description: "Cycle between Room, Dim, Swarm, and Ink. Hold Shift to go back.",
  },
  {
    id: "audioMode",
    label: "Audio mode",
    description: "Cycle between Clean, Slowed, Next Room, and Vinyl. Hold Shift to go back.",
  },
] as const;

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  playingMode: "c",
  lyricsMode: "l",
  visualizerMode: "v",
  audioMode: "e",
};

const STORAGE_KEY = "moosik_shortcuts";
const SYNC_EVENT = "moosik:shortcuts";

export function normalizeShortcutKey(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 1 && /^[a-z0-9]$/.test(trimmed)) return trimmed;
  return null;
}

export function formatShortcutKey(key: string): string {
  return key.toUpperCase();
}

function readSavedShortcuts(): ShortcutMap {
  if (typeof window === "undefined") return { ...DEFAULT_SHORTCUTS };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SHORTCUTS };
    const parsed = JSON.parse(raw) as Partial<Record<ShortcutAction, string>>;
    return {
      playingMode: normalizeShortcutKey(parsed.playingMode) ?? DEFAULT_SHORTCUTS.playingMode,
      lyricsMode: normalizeShortcutKey(parsed.lyricsMode) ?? DEFAULT_SHORTCUTS.lyricsMode,
      visualizerMode: normalizeShortcutKey(parsed.visualizerMode) ?? DEFAULT_SHORTCUTS.visualizerMode,
      audioMode: normalizeShortcutKey(parsed.audioMode) ?? DEFAULT_SHORTCUTS.audioMode,
    };
  } catch {
    return { ...DEFAULT_SHORTCUTS };
  }
}

export function useShortcuts(): {
  shortcuts: ShortcutMap;
  setShortcut: (action: ShortcutAction, rawKey: string) => void;
  resetShortcuts: () => void;
} {
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(DEFAULT_SHORTCUTS);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setShortcuts(readSavedShortcuts());

    const onSync = (e: Event) => {
      const next = (e as CustomEvent).detail as ShortcutMap | undefined;
      if (next && typeof next === "object") {
        setShortcuts(next);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setShortcuts(readSavedShortcuts());
      }
    };
    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const persist = useCallback((next: ShortcutMap) => {
    setShortcuts(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: next }));
    }
  }, []);

  const setShortcut = useCallback(
    (action: ShortcutAction, rawKey: string) => {
      const key = normalizeShortcutKey(rawKey);
      if (!key) return;
      persist({ ...readSavedShortcuts(), [action]: key });
    },
    [persist]
  );

  const resetShortcuts = useCallback(() => {
    persist({ ...DEFAULT_SHORTCUTS });
  }, [persist]);

  return { shortcuts, setShortcut, resetShortcuts };
}
