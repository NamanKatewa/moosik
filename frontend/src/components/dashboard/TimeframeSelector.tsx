"use client";

import { cn } from "@/lib/utils";

interface TimeframeSelectorProps {
  current: string;
  onChange: (value: string) => void;
}

export default function TimeframeSelector({ current, onChange }: TimeframeSelectorProps) {
  const options = [
    { label: "Last 4 Weeks", value: "4w" },
    { label: "Last 6 Months", value: "6m" },
    { label: "Last 1 Year", value: "1y" },
    { label: "All Time", value: "all" },
  ];

  return (
    <div className="inline-flex rounded-lg border border-border bg-[#12131A] p-1">
      {options.map((opt) => (
        <button
          key={opt.value}
          onClick={() => onChange(opt.value)}
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-semibold transition-all sm:text-sm",
            current === opt.value
              ? "bg-indigo-600 text-white shadow-sm"
              : "text-slate-400 hover:text-slate-200"
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
