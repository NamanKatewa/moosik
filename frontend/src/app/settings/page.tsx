"use client";

import { Suspense } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";

const PanelLoading = () => <div className="h-48 rounded-xl bg-[#0F0F0F] animate-pulse" />;
const ConnectionsPanel = dynamic(() => import("@/components/settings/ConnectionsPanel"), { loading: PanelLoading });
const StatsPanel = dynamic(() => import("@/components/settings/StatsPanel"), { loading: PanelLoading });
const WrappedPanel = dynamic(() => import("@/components/settings/WrappedPanel"), { loading: PanelLoading });
const CleanPanel = dynamic(() => import("@/components/settings/CleanPanel"), { loading: PanelLoading });
const StudioPanel = dynamic(() => import("@/components/settings/StudioPanel"), { loading: PanelLoading });
const SyncPanel = dynamic(() => import("@/components/settings/SyncPanel"), { loading: PanelLoading });
const ImportPanel = dynamic(() => import("@/components/settings/ImportPanel"), { loading: PanelLoading });
const DesktopSettingsPanel = dynamic(() => import("@/components/settings/DesktopSettingsPanel"), { loading: PanelLoading });

const SETTINGS_TABS = [
  { id: "connections", label: "Connections" },
  { id: "stats", label: "Stats" },
  { id: "wrapped", label: "Wrapped" },
  { id: "clean", label: "Playlist Clean" },
  { id: "studio", label: "AI Studio" },
  { id: "sync", label: "Spotify Sync" },
  { id: "import", label: "Import" },
  { id: "desktop", label: "Desktop & AI" },
] as const;

type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];

function SettingsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawTab = (searchParams?.get("tab") || "connections").toLowerCase();
  const activeTab: SettingsTabId = SETTINGS_TABS.some((t) => t.id === rawTab)
    ? (rawTab as SettingsTabId)
    : "connections";
  const playlistParam = searchParams?.get("playlist");

  const handleSelectTab = (tabId: SettingsTabId) => {
    router.replace(`/settings?tab=${tabId}`, { scroll: false });
  };

  return (
    <div className="space-y-6">
      {/* Header & Horizontal Tab Strip */}
      <div className="space-y-4 border-b border-white/10 pb-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Settings</h1>
          <p className="mt-1 text-xs text-[#AAAAAA]">
            Manage accounts, scrobbling, listening stats, Wrapped, and playlist tools.
          </p>
        </div>

        <nav
          aria-label="Settings sections"
          className="flex items-center gap-1 overflow-x-auto pb-1 -mb-1"
        >
          {SETTINGS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => handleSelectTab(tab.id)}
                className={`whitespace-nowrap rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-white text-[#030303]"
                    : "text-[#AAAAAA] hover:bg-white/10 hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Active Panel */}
      <div>
        {activeTab === "connections" && <ConnectionsPanel />}
        {activeTab === "stats" && <StatsPanel />}
        {activeTab === "wrapped" && <WrappedPanel />}
        {activeTab === "clean" && <CleanPanel initialPlaylistId={playlistParam} />}
        {activeTab === "studio" && <StudioPanel />}
        {activeTab === "sync" && <SyncPanel />}
        {activeTab === "import" && <ImportPanel />}
        {activeTab === "desktop" && <DesktopSettingsPanel />}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4 py-6">
          <div className="h-8 w-40 rounded bg-[#1A1A1A] animate-pulse" />
          <div className="h-48 rounded-xl bg-[#0F0F0F] animate-pulse" />
        </div>
      }
    >
      <SettingsContent />
    </Suspense>
  );
}
