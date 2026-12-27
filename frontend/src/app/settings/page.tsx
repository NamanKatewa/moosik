"use client";

import { Suspense, useEffect } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeftRight,
  HardDrive,
  Link2,
  SlidersHorizontal,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { SettingsSkeleton } from "@/components/settings/SettingsPrimitives";

const GeneralPanel = dynamic(() => import("@/components/settings/GeneralPanel"), {
  loading: () => <SettingsSkeleton rows={3} />,
});
const ConnectionsPanel = dynamic(() => import("@/components/settings/ConnectionsPanel"), {
  loading: () => <SettingsSkeleton rows={4} />,
});
const CleanPanel = dynamic(() => import("@/components/settings/CleanPanel"), {
  loading: () => <SettingsSkeleton rows={3} />,
});
const SyncPanel = dynamic(() => import("@/components/settings/SyncPanel"), {
  loading: () => <SettingsSkeleton rows={3} />,
});
const ImportPanel = dynamic(() => import("@/components/settings/ImportPanel"), {
  loading: () => <SettingsSkeleton rows={3} />,
});
const DesktopSettingsPanel = dynamic(() => import("@/components/settings/DesktopSettingsPanel"), {
  loading: () => <SettingsSkeleton rows={3} />,
});

type SettingsTabId =
  | "general"
  | "connections"
  | "desktop"
  | "import"
  | "clean"
  | "sync";

interface SettingsNavItem {
  id: SettingsTabId;
  label: string;
  icon: LucideIcon;
}

interface SettingsNavGroup {
  heading: string;
  items: SettingsNavItem[];
}

const SETTINGS_GROUPS: SettingsNavGroup[] = [
  {
    heading: "App",
    items: [
      { id: "general", label: "General", icon: SlidersHorizontal },
      { id: "connections", label: "Connections", icon: Link2 },
      { id: "desktop", label: "Storage & app", icon: HardDrive },
    ],
  },
  {
    heading: "Library",
    items: [
      { id: "import", label: "Import history", icon: Upload },
      { id: "sync", label: "Spotify sync", icon: ArrowLeftRight },
    ],
  },
];

const ALL_TABS = SETTINGS_GROUPS.flatMap((g) => g.items);

const VALID_TAB_IDS = new Set<SettingsTabId>([
  ...ALL_TABS.map((t) => t.id),
  "clean",
]);

function SettingsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawTab = (searchParams?.get("tab") || "general").toLowerCase();
  const isLegacyStatsTab = rawTab === "stats";
  const activeTab: SettingsTabId = VALID_TAB_IDS.has(rawTab as SettingsTabId)
    ? (rawTab as SettingsTabId)
    : "general";
  const playlistParam = searchParams?.get("playlist");

  useEffect(() => {
    if (isLegacyStatsTab) {
      router.replace("/stats", { scroll: false });
    }
  }, [isLegacyStatsTab, router]);

  if (isLegacyStatsTab) {
    return <SettingsSkeleton rows={3} />;
  }

  const handleSelectTab = (tabId: SettingsTabId) => {
    router.replace(`/settings?tab=${tabId}`, { scroll: false });
  };

  return (
    <div className="space-y-6">
      <header className="border-b border-white/[0.08] pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-white">Settings</h1>
        <p className="mt-1 text-xs text-[#A3A3A3]">
          Playback preferences, accounts, local storage, and library tools. Everything stays on your machine.
        </p>
      </header>

      <div className="flex flex-col lg:flex-row lg:items-start gap-6 lg:gap-10">
        {/* Desktop grouped rail */}
        <nav
          aria-label="Settings sections"
          className="hidden lg:block lg:w-52 lg:shrink-0 lg:sticky lg:top-20 space-y-5"
        >
          {SETTINGS_GROUPS.map((group) => (
            <div key={group.heading} className="space-y-1">
              <p className="px-3 text-[11px] font-medium text-[#737373]">{group.heading}</p>
              <div className="space-y-0.5">
                {group.items.map((tab) => {
                  const active = activeTab === tab.id;
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => handleSelectTab(tab.id)}
                      aria-current={active ? "page" : undefined}
                      className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
                        active
                          ? "bg-white/[0.1] text-white"
                          : "text-[#A3A3A3] hover:bg-white/[0.05] hover:text-white"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-white" : "text-[#737373]"
                        }`}
                      />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Mobile / tablet compact horizontal strip */}
        <nav
          aria-label="Settings sections"
          className="flex lg:hidden items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1"
        >
          {ALL_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectTab(tab.id)}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
                  active
                    ? "bg-white text-[#030303]"
                    : "text-[#A3A3A3] hover:bg-white/[0.08] hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Active Panel */}
        <div className="min-w-0 flex-1">
          {activeTab === "general" && <GeneralPanel />}
          {activeTab === "connections" && <ConnectionsPanel />}
          {activeTab === "desktop" && <DesktopSettingsPanel />}
          {activeTab === "import" && <ImportPanel />}
          {activeTab === "sync" && <SyncPanel />}
          {activeTab === "clean" && <CleanPanel initialPlaylistId={playlistParam} />}
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <div className="border-b border-white/[0.08] pb-5 space-y-2">
            <div className="h-7 w-32 rounded bg-white/[0.08] animate-pulse" />
            <div className="h-3 w-72 rounded bg-white/[0.05] animate-pulse" />
          </div>
          <SettingsSkeleton rows={3} />
        </div>
      }
    >
      <SettingsContent />
    </Suspense>
  );
}
