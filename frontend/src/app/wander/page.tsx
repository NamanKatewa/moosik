"use client";

import { useState } from "react";
import { CloudSun, Compass, Disc3, History, Sparkles } from "lucide-react";
import ListeningWeather from "@/components/wander/ListeningWeather";
import RabbitHoleTrail from "@/components/wander/RabbitHoleTrail";
import ListeningConstellation from "@/components/wander/ListeningConstellation";
import HistoryPlayground from "@/components/wander/HistoryPlayground";
import CrateDigLab from "@/components/wander/CrateDigLab";

type WanderTab = "weather" | "rabbit-hole" | "constellation" | "history" | "crate-dig";

const TABS: Array<{ id: WanderTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "rabbit-hole", label: "Rabbit Hole", icon: Compass },
  { id: "weather", label: "Weather", icon: CloudSun },
  { id: "constellation", label: "Constellations", icon: Sparkles },
  { id: "history", label: "Play History", icon: History },
  { id: "crate-dig", label: "Crate Dig", icon: Disc3 },
];

export default function WanderPage() {
  const [tab, setTab] = useState<WanderTab>("rabbit-hole");
  const [rabbitSeed, setRabbitSeed] = useState<
    { track: string; artist: string; video_id?: string | null } | undefined
  >(undefined);

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col gap-4 border-b border-white/10 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Wander</h1>
          <p className="mt-1 text-xs text-[#AAAAAA]">
            Turn your listening history into trails, forecasts, star maps, and crate-digging experiments.
          </p>
        </div>

        <nav aria-label="Wander experiences" className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-white text-[#030303] font-semibold"
                    : "border border-white/10 bg-[#121212] text-[#AAAAAA] hover:text-white hover:bg-white/10"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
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
              setTab("rabbit-hole");
            }}
          />
        )}
        {tab === "history" && <HistoryPlayground />}
        {tab === "crate-dig" && <CrateDigLab />}
      </div>
    </div>
  );
}
