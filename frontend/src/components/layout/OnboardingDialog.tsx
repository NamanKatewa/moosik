"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSettings, updateSetting } from "@/lib/api";

export default function OnboardingDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    getSettings().then((settings) => {
      setOpen(!settings.some((item) => item.key === "onboarding_completed" && item.value === "true"));
    }).catch(() => {});
  }, []);

  if (!open) return null;
  const finish = async () => {
    setBusy(true);
    try {
      await updateSetting("onboarding_completed", "true");
      setOpen(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save setup state.");
    } finally { setBusy(false); }
  };

  const connect = async () => {
    if (!window.moosik) { router.push("/settings?tab=connections"); return; }
    setBusy(true);
    setMessage("");
    try {
      const result = await window.moosik.connectYtm();
      if (result.success) setMessage(result.message || "YouTube Music connected.");
      else setMessage(result.message || "You can connect later in Settings.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "You can connect later in Settings."); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/80 p-5 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <div className="w-full max-w-xl rounded-2xl border border-white/10 bg-[#0b0b0b] p-7 shadow-2xl">
        <p className="text-xs uppercase tracking-[0.25em] text-[#999]">Welcome to moosik</p>
        <h1 id="welcome-title" className="mt-3 text-3xl font-semibold text-white">Your music, on your device.</h1>
        <p className="mt-3 text-sm leading-6 text-[#aaa]">Your listening history, playlists, and account sessions are stored locally. You can start exploring now and connect accounts only when you need their features.</p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <button onClick={connect} disabled={busy} className="rounded-xl bg-white px-4 py-3 text-left text-sm font-semibold text-black disabled:opacity-50">Connect YouTube Music<span className="mt-1 block text-xs font-normal text-neutral-600">Optional · library and playlist tools</span></button>
          <button onClick={() => void finish().then(() => router.push("/settings?tab=sync"))} className="rounded-xl border border-white/15 px-4 py-3 text-left text-sm font-semibold text-white">Set up Spotify<span className="mt-1 block text-xs font-normal text-[#999]">Optional · private playlists and liked songs</span></button>
        </div>
        <p className="mt-4 min-h-5 text-xs text-[#aaa]" aria-live="polite">{message}</p>
        <div className="mt-4 flex items-center justify-between gap-3">
          <button onClick={() => void finish().then(() => router.push("/settings?tab=desktop"))} className="text-xs text-[#aaa] underline underline-offset-4">Import a previous moosik database</button>
          <button onClick={finish} disabled={busy} className="rounded-full border border-white/20 px-4 py-2 text-xs text-white hover:bg-white/10 disabled:opacity-50">{busy ? "Saving…" : "Explore moosik"}</button>
        </div>
      </div>
    </div>
  );
}
