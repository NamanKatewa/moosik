"use client";

import { useCallback, useEffect, useState } from "react";

export type RoomMood = "room" | "crt" | "amber";

const STORAGE_KEY = "moosik_room_mood";
const SYNC_EVENT = "moosik:room-mood";

function readSavedRoomMood(): RoomMood {
  if (typeof window === "undefined") return "room";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "room" || saved === "crt" || saved === "amber") return saved;
  } catch {}
  return "room";
}

export function useRoomMood(): [RoomMood, (next: RoomMood) => void] {
  const [roomMood, setRoomMoodState] = useState<RoomMood>(readSavedRoomMood);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSync = (e: Event) => {
      const next = (e as CustomEvent).detail;
      if (next === "room" || next === "crt" || next === "amber") {
        setRoomMoodState(next);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && (e.newValue === "room" || e.newValue === "crt" || e.newValue === "amber")) {
        setRoomMoodState(e.newValue);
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
