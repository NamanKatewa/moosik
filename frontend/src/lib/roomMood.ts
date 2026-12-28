"use client";

import { useCallback, useEffect, useState } from "react";

export type RoomMood = "room" | "dim" | "swarm" | "ink";

export interface RoomMoodOption {
  id: RoomMood;
  label: string;
  description: string;
}

export const ROOM_MOOD_OPTIONS: readonly RoomMoodOption[] = [
  { id: "room", label: "Room", description: "Kawarp shader backdrop" },
  { id: "dim", label: "Dim", description: "Warm tungsten listening lamp" },
  { id: "swarm", label: "Swarm", description: "Reactive GPU particle ribbon over Kawarp" },
  { id: "ink", label: "Ink", description: "Reactive velvet smoke over Kawarp" },
] as const;

export type ParallelVisualizerVariant = "swarm" | "ink";

export function isParallelVisualizer(mood: RoomMood): mood is ParallelVisualizerVariant {
  return mood === "swarm" || mood === "ink";
}

const VALID_MOODS = new Set<RoomMood>(ROOM_MOOD_OPTIONS.map((o) => o.id));
const STORAGE_KEY = "moosik_room_mood";
const SYNC_EVENT = "moosik:room-mood";

function normalizeRoomMood(value: string | null): RoomMood | null {
  if (!value) return null;
  if (value === "amber") return "dim";
  if (value === "aurora" || value === "caustics" || value === "halo") return "room";
  return VALID_MOODS.has(value as RoomMood) ? (value as RoomMood) : null;
}

function readSavedRoomMood(): RoomMood {
  if (typeof window === "undefined") return "room";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    const normalized = normalizeRoomMood(saved);
    if (normalized) {
      if (saved !== normalized) localStorage.setItem(STORAGE_KEY, normalized);
      return normalized;
    }
  } catch {}
  return "room";
}

export function getNextRoomMood(current: RoomMood, delta: 1 | -1 = 1): RoomMood {
  const idx = ROOM_MOOD_OPTIONS.findIndex((o) => o.id === current);
  const base = idx === -1 ? 0 : idx;
  const nextIdx = (base + delta + ROOM_MOOD_OPTIONS.length) % ROOM_MOOD_OPTIONS.length;
  return ROOM_MOOD_OPTIONS[nextIdx].id;
}

export function useRoomMood(): [RoomMood, (next: RoomMood) => void] {
  const [roomMood, setRoomMoodState] = useState<RoomMood>("room");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = readSavedRoomMood();
    if (saved !== "room") {
      setRoomMoodState(saved);
    }
    const onSync = (e: Event) => {
      const normalized = normalizeRoomMood((e as CustomEvent).detail ?? null);
      if (normalized) {
        setRoomMoodState(normalized);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const normalized = normalizeRoomMood(e.newValue);
        if (normalized) setRoomMoodState(normalized);
      }
    };
    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setRoomMood = useCallback((next: RoomMood) => {
    setRoomMoodState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: next }));
    }
  }, []);

  return [roomMood, setRoomMood];
}
