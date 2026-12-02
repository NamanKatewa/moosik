"use client";

import { useState } from "react";
import { Check, Copy, Receipt } from "lucide-react";
import { WrappedFreshness, WrappedReceiptData } from "@/lib/api";

interface ListeningReceiptProps {
  receipts: WrappedReceiptData;
  year: number;
  freshness: WrappedFreshness;
}

export default function ListeningReceipt({ receipts, year, freshness }: ListeningReceiptProps) {
  const [tab, setTab] = useState<"tracks" | "artists" | "albums" | "monthly">("tracks");
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    const lines = [
      `MOOSIK LISTENING RECEIPT // ${year}`,
      `TOTAL: ${freshness.total_hours} HRS (${freshness.qualified_plays.toLocaleString()} QUALIFIED PLAYS)`,
      `----------------------------------------`,
      ...receipts.top_tracks.slice(0, 10).map(
        (t) => `${String(t.rank).padStart(2, "0")}. ${t.track} - ${t.artist} [${t.play_count}x / ${Math.round(t.total_minutes)}m]`
      ),
      `----------------------------------------`,
      `TOP ARTISTS: ${receipts.top_artists.slice(0, 5).map((a) => a.artist).join(", ")}`,
    ];
    navigator.clipboard.writeText(lines.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="rounded-2xl border border-chassis bg-surface p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-chassis/60">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-chassis bg-surface-elevated text-amber-400">
            <Receipt className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-white tracking-tight">Listening Receipts</h3>
            <p className="text-xs text-slate-400">
              Top 20 tracks, top 20 artists, album ledger, and month-by-month breakdown
            </p>
          </div>
        </div>

        <button
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-chassis bg-surface-elevated px-3 py-1.5 font-mono text-xs text-slate-200 hover:border-slate-500 transition-colors"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied summary" : "Copy receipt"}
        </button>
      </div>

      {/* Category Switcher */}
      <div className="mt-4 flex flex-wrap gap-1.5">
        {[
          { id: "tracks", label: `Top ${receipts.top_tracks.length} Tracks` },
          { id: "artists", label: `Top ${receipts.top_artists.length} Artists` },
          { id: "albums", label: `Top ${receipts.top_albums.length} Albums` },
          { id: "monthly", label: "Month by Month" },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id as typeof tab)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === item.id
                ? "bg-white text-black font-semibold"
                : "bg-surface-elevated text-slate-400 border border-chassis hover:text-white"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Receipt Tape Sheet */}
      <div className="mt-5 rounded-xl border border-dashed border-chassis bg-[#0B0D13] p-4 sm:p-5 font-mono text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-dashed border-chassis text-[11px] text-slate-400 uppercase tracking-wider">
          <span>ORDER #MOOSIK-{year}</span>
          <span>
            {freshness.total_hours}h · {freshness.qualified_plays.toLocaleString()} plays
          </span>
        </div>

        {tab === "tracks" && (
          <div className="divide-y divide-chassis/40">
            {receipts.top_tracks.map((t) => (
              <div key={`${t.rank}-${t.track}`} className="py-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-slate-500 w-6 shrink-0 tabular-nums">
                    {t.rank < 10 ? `0${t.rank}` : t.rank}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-slate-100 font-semibold">{t.track}</p>
                    <p className="truncate text-[11px] text-slate-500">{t.artist}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 tabular-nums">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      t.platform_tag === "SPT"
                        ? "bg-spotify/15 text-spotify"
                        : t.platform_tag === "YTM"
                        ? "bg-youtube/15 text-youtube"
                        : "bg-indigo-500/15 text-indigo-300"
                    }`}
                  >
                    {t.platform_tag}
                  </span>
                  <span className="text-slate-300 w-10 text-right">{t.play_count}x</span>
                  <span className="text-slate-400 w-14 text-right">{Math.round(t.total_minutes)}m</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "artists" && (
          <div className="divide-y divide-chassis/40">
            {receipts.top_artists.map((a) => (
              <div key={`${a.rank}-${a.artist}`} className="py-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-slate-500 w-6 shrink-0 tabular-nums">
                    {a.rank < 10 ? `0${a.rank}` : a.rank}
                  </span>
                  <span className="truncate text-slate-100 font-semibold">{a.artist}</span>
                </div>
                <div className="flex items-center gap-4 shrink-0 tabular-nums">
                  <span className="text-slate-300">{a.play_count} plays</span>
                  <span className="text-slate-400 w-16 text-right">{Math.round(a.total_minutes)}m</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "albums" && (
          <div className="divide-y divide-chassis/40">
            {receipts.top_albums.map((alb) => (
              <div key={`${alb.rank}-${alb.album}-${alb.artist}`} className="py-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-slate-500 w-6 shrink-0 tabular-nums">
                    {alb.rank < 10 ? `0${alb.rank}` : alb.rank}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-slate-100 font-semibold">{alb.album}</p>
                    <p className="truncate text-[11px] text-slate-500">
                      {alb.artist} {alb.release_year ? `(${alb.release_year})` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0 tabular-nums">
                  <span className="text-slate-300">{alb.play_count} plays</span>
                  <span className="text-slate-400 w-16 text-right">{Math.round(alb.total_minutes)}m</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "monthly" && (
          <div className="divide-y divide-chassis/40">
            {receipts.monthly.map((m) => (
              <div key={m.month} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-amber-400 font-bold w-9 shrink-0">{m.month}</span>
                  <div className="min-w-0">
                    <p className="truncate text-slate-200">{m.top_artist || "—"}</p>
                    <p className="truncate text-[11px] text-slate-500">Top track: {m.top_track || "—"}</p>
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0 tabular-nums">
                  <span className="text-slate-300">{m.plays.toLocaleString()} plays</span>
                  <span className="text-slate-400 w-16 text-right">{Math.round(m.total_minutes)}m</span>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-3 pt-3 border-t border-dashed border-chassis flex items-center justify-between text-[11px] text-slate-500">
          <span>THANK YOU FOR LISTENING</span>
          <span>SPT + YTM MERGED LEDGER</span>
        </div>
      </div>
    </div>
  );
}
