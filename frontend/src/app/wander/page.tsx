"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import ListeningWeather from "@/components/wander/ListeningWeather";
import RabbitHoleTrail from "@/components/wander/RabbitHoleTrail";
import ListeningConstellation from "@/components/wander/ListeningConstellation";
import HistoryPlayground from "@/components/wander/HistoryPlayground";
import CrateDigLab from "@/components/wander/CrateDigLab";

type WanderTab = "rabbit-hole" | "weather" | "constellation" | "history" | "crate-dig";

const TABS: Array<{ id: WanderTab; label: string }> = [
  { id: "rabbit-hole", label: "Rabbit Hole" },
  { id: "weather", label: "Weather" },
  { id: "constellation", label: "Constellations" },
  { id: "history", label: "Play History" },
  { id: "crate-dig", label: "Crate Dig" },
];

function AtlasContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = (searchParams?.get("tab") || "rabbit-hole").toLowerCase();
  const tab: WanderTab = TABS.some((t) => t.id === rawTab)
    ? (rawTab as WanderTab)
    : "rabbit-hole";

  const [rabbitSeed, setRabbitSeed] = useState<
    { track: string; artist: string; video_id?: string | null } | undefined
  >(undefined);

  const selectTab = (next: WanderTab) => {
    router.replace(`/wander?tab=${next}`, { scroll: false });
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Atlas <span className="text-sm font-medium text-white/45">(Beta)</span>
          </h1>
          <p className="mt-1 text-xs text-[#AAAAAA]">
            Walk your listening history, follow what connects, and dig up records you forgot you loved.
          </p>
        </div>

        <nav
          aria-label="Atlas sections"
          className="inline-flex items-center gap-0.5 rounded-full bg-white/[0.08] border border-white/10 p-1 text-xs font-medium backdrop-blur-md max-w-full overflow-x-auto"
        >
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => selectTab(t.id)}
                className={`whitespace-nowrap rounded-full px-3.5 py-1.5 transition-colors duration-200 ${
                  active
                    ? "bg-white text-[#030303] font-semibold shadow-sm"
                    : "text-white/70 hover:text-white"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </nav>
      </div>

      <div>
        <div className={tab === "rabbit-hole" ? "block" : "hidden"}>
          <RabbitHoleTrail initialSeed={rabbitSeed} />
        </div>
        {tab === "weather" && <ListeningWeather />}
        {tab === "constellation" && (
          <ListeningConstellation
            onStartRabbitHole={(seed) => {
              setRabbitSeed({ ...seed });
              selectTab("rabbit-hole");
            }}
          />
        )}
        {tab === "history" && <HistoryPlayground />}
        {tab === "crate-dig" && <CrateDigLab />}
      </div>
    </div>
  );
}

export default function WanderPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6 pt-2">
          <div className="h-14 w-56 rounded-lg bg-[#0F0F0F] animate-pulse" />
          <div className="h-64 rounded-xl bg-[#0F0F0F] animate-pulse" />
        </div>
      }
    >
      <AtlasContent />
    </Suspense>
  );
}
