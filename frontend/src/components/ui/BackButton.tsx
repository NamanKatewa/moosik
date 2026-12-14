"use client";

import { ArrowLeft } from "lucide-react";

interface BackButtonProps {
  onClick: () => void;
  ariaLabel?: string;
}

export default function BackButton({ onClick, ariaLabel = "Go back" }: BackButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-white transition-colors"
    >
      <ArrowLeft className="h-6 w-6" />
    </button>
  );
}
