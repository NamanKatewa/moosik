"use client";

import { useCallback, useEffect, useState } from "react";

export type RoomMood = "room" | "dim";

const STORAGE_KEY = "moosik_room_mood";
const SYNC_EVENT = "moosik:room-mood";

function normalizeRoomMood(value: string | null): RoomMood | null {
  if (value === "room" || value === "dim") return value;
  if (value === "amber") return "dim";
  return null;
}

function readSavedRoomMood(): RoomMood {
  if (typeof window === "undefined") return "room";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    const normalized = normalizeRoomMood(saved);
    if (normalized) {
      if (saved === "amber") localStorage.setItem(STORAGE_KEY, "dim");
      return normalized;
    }
  } catch {}
  return "room";
}

export function useRoomMood(): [RoomMood, (next: RoomMood) => void] {
  const [roomMood, setRoomMoodState] = useState<RoomMood>(readSavedRoomMood);

  useEffect(() => {
    if (typeof window === "undefined") return;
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
