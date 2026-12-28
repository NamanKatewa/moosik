"use client";

import { useEffect, useState } from "react";
import { getSettings, updateSetting } from "@/lib/api";
import { usePlayer, type VideoQuality } from "@/components/player/PlayerContext";
import { type DspPreset } from "@/lib/audioAnalyser";
import { ROOM_MOOD_OPTIONS as ALL_ROOM_MOODS, useRoomMood, type RoomMood } from "@/lib/roomMood";
import {
  formatShortcutKey,
  normalizeShortcutKey,
  SHORTCUT_META,
  type ShortcutAction,
  useShortcuts,
} from "@/lib/shortcuts";
import {
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsSkeleton,
  SettingsStatusNote,
  SettingsSwitch,
} from "@/components/settings/SettingsPrimitives";

type LyricsViewStyle = "poster" | "word" | "line" | "hide";

const ROOM_MOOD_OPTIONS = ALL_ROOM_MOODS.map((o) => ({
  value: o.id as RoomMood,
  label: o.label,
}));

const LYRICS_STYLE_OPTIONS = [
  { value: "poster" as LyricsViewStyle, label: "Poster" },
  { value: "word" as LyricsViewStyle, label: "Word" },
  { value: "line" as LyricsViewStyle, label: "Line" },
  { value: "hide" as LyricsViewStyle, label: "Hidden" },
] as const;

const DSP_PRESET_OPTIONS = [
  { value: "clean" as DspPreset, label: "Clean" },
  { value: "slowed" as DspPreset, label: "Slowed" },
  { value: "wall" as DspPreset, label: "Next Room" },
  { value: "vinyl" as DspPreset, label: "Vinyl" },
] as const;

const VIDEO_QUALITY_OPTIONS = [
  { value: 360 as VideoQuality, label: "360p" },
  { value: 480 as VideoQuality, label: "480p" },
  { value: 720 as VideoQuality, label: "720p" },
  { value: 1080 as VideoQuality, label: "1080p" },
] as const;

function readLyricsStyle(): LyricsViewStyle {
  if (typeof window === "undefined") return "poster";
  try {
    const saved = localStorage.getItem("moosik_lyrics_view_style");
    if (saved === "word" || saved === "line" || saved === "poster" || saved === "hide") {
      return saved;
    }
  } catch {}
  return "poster";
}

export default function GeneralPanel() {
  const { dspPreset, setDspPreset, videoQuality, setVideoQuality } = usePlayer();
  const [roomMood, setRoomMood] = useRoomMood();
  const { shortcuts, setShortcut, resetShortcuts } = useShortcuts();
  const [recordingAction, setRecordingAction] = useState<ShortcutAction | null>(null);

  const [lyricsStyle, setLyricsStyle] = useState<LyricsViewStyle>(readLyricsStyle);
  const [liveScrobble, setLiveScrobble] = useState(true);
  const [savingScrobble, setSavingScrobble] = useState(false);
  const [minimizeToTray, setMinimizeToTray] = useState(true);
  const [savingTray, setSavingTray] = useState(false);
  const [hasDesktopBridge, setHasDesktopBridge] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setHasDesktopBridge(Boolean(window.moosik));

    const onStyleSync = (e: Event) => {
      const next = (e as CustomEvent).detail;
      if (next === "word" || next === "line" || next === "poster" || next === "hide") {
        setLyricsStyle(next);
      }
    };
    window.addEventListener("moosik:lyrics-style", onStyleSync);

    Promise.all([
      getSettings(),
      window.moosik?.getMinimizeToTray?.().catch(() => null) ?? Promise.resolve(null),
    ])
      .then(([settings, tray]) => {
        const map = new Map(settings.map((s) => [s.key, s.value]));
        setLiveScrobble(map.get("live_scrobble_enabled") !== "false");
        if (typeof tray === "boolean") setMinimizeToTray(tray);
      })
      .catch(() => {
        setError("Could not load saved preferences from the local database.");
      })
      .finally(() => setLoading(false));

    return () => window.removeEventListener("moosik:lyrics-style", onStyleSync);
  }, []);

  const handleLyricsStyleChange = (next: LyricsViewStyle) => {
    setLyricsStyle(next);
    try {
      localStorage.setItem("moosik_lyrics_view_style", next);
    } catch {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("moosik:lyrics-style", { detail: next }));
    }
  };

  const handleToggleScrobble = async () => {
    const next = !liveScrobble;
    setLiveScrobble(next);
    setSavingScrobble(true);
    setError(null);
    try {
      await updateSetting("live_scrobble_enabled", next ? "true" : "false");
    } catch {
      setLiveScrobble(!next);
      setError("Could not save live scrobbling preference.");
    } finally {
      setSavingScrobble(false);
    }
  };

  const handleToggleTray = async () => {
    if (!window.moosik?.setMinimizeToTray) return;
    setSavingTray(true);
    setError(null);
    try {
      const updated = await window.moosik.setMinimizeToTray(!minimizeToTray);
      setMinimizeToTray(updated);
    } catch {
      setError("Could not update window close behavior.");
    } finally {
      setSavingTray(false);
    }
  };

  useEffect(() => {
    if (!recordingAction || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingAction(null);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const valid = normalizeShortcutKey(e.key);
      if (!valid) return;
      setShortcut(recordingAction, valid);
      setRecordingAction(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingAction, setShortcut]);

  if (loading) {
    return <SettingsSkeleton rows={3} />;
  }

  return (
    <div className="max-w-3xl divide-y divide-white/[0.08]">
      {error && (
        <div className="pb-4">
          <SettingsStatusNote tone="error" onDismiss={() => setError(null)}>
            {error}
          </SettingsStatusNote>
        </div>
      )}

      <SettingsSection
        title="Appearance and lyrics"
        description="Controls apply right away and stay saved on this device."
      >
        <div className="divide-y divide-white/[0.06]">
          <SettingsRow
            label="Visualizer mode"
            description="Choose the background visualizer for Now Playing and the matching seekbar style."
          >
            <SettingsSegmented
              options={ROOM_MOOD_OPTIONS}
              value={roomMood}
              onChange={setRoomMood}
              ariaLabel="Visualizer mode"
            />
          </SettingsRow>

          <SettingsRow
            label="Lyrics view"
            description="Choose how synced lyrics appear inside Now Playing."
          >
            <SettingsSegmented
              options={LYRICS_STYLE_OPTIONS}
              value={lyricsStyle}
              onChange={handleLyricsStyleChange}
              ariaLabel="Lyrics view"
            />
          </SettingsRow>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Playback"
        description="Audio texture and video quality defaults for every track you play."
      >
        <div className="divide-y divide-white/[0.06]">
          <SettingsRow
            label="Audio texture"
            description="Live Web Audio effect applied to playback. Clean leaves the track untouched."
          >
            <SettingsSegmented
              options={DSP_PRESET_OPTIONS}
              value={dspPreset}
              onChange={setDspPreset}
              ariaLabel="Audio texture"
            />
          </SettingsRow>

          <SettingsRow
            label="Music video quality"
            description="Maximum resolution requested when switching to video mode."
          >
            <SettingsSegmented
              options={VIDEO_QUALITY_OPTIONS}
              value={videoQuality}
              onChange={setVideoQuality}
              ariaLabel="Music video quality"
            />
          </SettingsRow>

          <SettingsRow
            label="Live playback scrobbling"
            description="Save tracks played for at least 30 seconds to your local listening history."
          >
            <SettingsSwitch
              checked={liveScrobble}
              disabled={savingScrobble}
              onChange={handleToggleScrobble}
              label="Live playback scrobbling"
            />
          </SettingsRow>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Now Playing shortcuts"
        description="Press a key while Now Playing is open to cycle modes without hovering. Hold Shift to go back."
      >
        <div className="divide-y divide-white/[0.06]">
          {SHORTCUT_META.map((item) => {
            const isRecording = recordingAction === item.id;
            return (
              <SettingsRow
                key={item.id}
                label={item.label}
                description={item.description}
              >
                <button
                  type="button"
                  onClick={() => setRecordingAction(isRecording ? null : item.id)}
                  className={`min-w-[84px] rounded-md border px-3 py-1.5 text-xs font-medium tabular-nums transition-colors ${
                    isRecording
                      ? "border-white bg-white text-[#030303]"
                      : "border-white/15 bg-white/[0.06] text-white hover:bg-white/[0.12]"
                  }`}
                >
                  {isRecording ? "Press key..." : formatShortcutKey(shortcuts[item.id])}
                </button>
              </SettingsRow>
            );
          })}
          <div className="pt-3 flex justify-end">
            <button
              type="button"
              onClick={() => {
                setRecordingAction(null);
                resetShortcuts();
              }}
              className="text-xs font-medium text-white/60 hover:text-white transition-colors"
            >
              Reset defaults
            </button>
          </div>
        </div>
      </SettingsSection>

      {hasDesktopBridge && (
        <SettingsSection
          title="Window"
          description="Control how the desktop app behaves when you close it."
        >
          <SettingsRow
            label="Minimize to tray when closing"
            description="Keep music playing in the background. Quit anytime from the tray icon."
          >
            <SettingsSwitch
              checked={minimizeToTray}
              disabled={savingTray}
              onChange={handleToggleTray}
              label="Minimize to tray when closing"
            />
          </SettingsRow>
        </SettingsSection>
      )}
    </div>
  );
}
