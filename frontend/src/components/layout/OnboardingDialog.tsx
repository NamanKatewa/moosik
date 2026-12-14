"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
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
    <div
      className="fixed inset-0 z-[100] grid place-items-center bg-black/75 p-6 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
    >
      <div className="w-full max-w-lg rounded-3xl border border-white/[0.12] bg-[#0B0B0D]/90 p-10 sm:p-12 text-center shadow-2xl backdrop-blur-xl">
        <Image
          src="/logo.svg"
          alt="moosik"
          width={112}
          height={112}
          className="mx-auto h-28 w-28 object-contain"
        />

        <h1 id="welcome-title" className="mt-6 text-3xl font-semibold tracking-tight text-white">
          Welcome to moosik
        </h1>
        <p className="mt-3 text-sm leading-6 text-white/60">
          Everything stays local on your device. Connect YouTube Music to sync your playlists and library, or jump straight in.
        </p>

        <div className="mt-8 space-y-3">
          <button
            onClick={connect}
            disabled={busy}
            className="w-full rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-50 transition-colors"
          >
            Connect YouTube Music
          </button>
          <button
            onClick={finish}
            disabled={busy}
            className="w-full rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] px-6 py-3 text-sm font-medium text-white disabled:opacity-50 transition-colors"
          >
            {busy ? "Saving…" : "Explore moosik"}
          </button>
        </div>

        {message && (
          <p className="mt-4 text-xs text-white/65" aria-live="polite">
            {message}
          </p>
        )}

        <div className="mt-6">
          <button
            onClick={() => void finish().then(() => router.push("/settings?tab=desktop"))}
            className="text-xs text-white/45 hover:text-white/80 transition-colors"
          >
            Import a previous database
          </button>
        </div>
      </div>
    </div>
  );
}
