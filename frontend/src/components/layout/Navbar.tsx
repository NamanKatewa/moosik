"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeftRight, Award, Disc, ListMusic, Radio, Sliders, Sparkles, UploadCloud } from "lucide-react";
import { cn } from "@/lib/utils";

export default function Navbar() {
  const pathname = usePathname();

  const navItems = [
    { label: "Dashboard", href: "/", icon: Disc },
    { label: "Wrapped", href: "/wrapped", icon: Award },
    { label: "Playlists & Clean", href: "/playlists", icon: ListMusic },
    { label: "AI Studio", href: "/studio", icon: Sparkles },
    { label: "Spotify Sync", href: "/transfer", icon: ArrowLeftRight },
    { label: "Import Bay", href: "/upload", icon: UploadCloud },
    { label: "Settings", href: "/settings", icon: Sliders },
  ];

  return (
    <header className="sticky top-0 z-50 border-b border-chassis bg-[#08090C]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-3 group">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface border border-chassis shadow-inner group-hover:border-slate-500 transition-colors">
            <Radio className="h-4 w-4 text-indigo-400 group-hover:rotate-12 transition-transform duration-300" />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="font-mono text-base font-bold tracking-tight text-white">moosik</span>
              <span className="rounded bg-indigo-500/10 border border-indigo-500/20 px-1.5 py-0.2 text-[10px] font-mono text-indigo-400">
                v2.0
              </span>
            </div>
            <span className="text-[11px] text-slate-500 font-mono">
              YTM Companion & Telemetry
            </span>
          </div>
        </Link>

        {/* Nav Links */}
        <nav className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto py-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-all",
                  isActive
                    ? "bg-surface-elevated border border-chassis text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-200 hover:bg-surface/60"
                )}
              >
                <Icon className={cn("h-3.5 w-3.5", isActive ? "text-indigo-400" : "text-slate-500")} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
