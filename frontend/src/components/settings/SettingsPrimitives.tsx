"use client";

import { useState } from "react";
import { AlertCircle, Check, CheckCircle2, Copy, X } from "lucide-react";

interface SettingsSectionProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function SettingsSection({
  title,
  description,
  action,
  children,
  className = "",
}: SettingsSectionProps) {
  return (
    <section className={`py-6 first:pt-1 space-y-4 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-[65ch]">
          <h2 className="text-[15px] font-semibold tracking-tight text-white">{title}</h2>
          {description && (
            <p className="mt-1 text-xs leading-relaxed text-[#A3A3A3]">{description}</p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div>{children}</div>
    </section>
  );
}

interface SettingsRowProps {
  label: string;
  description?: string;
  htmlFor?: string;
  children: React.ReactNode;
}

export function SettingsRow({ label, description, htmlFor, children }: SettingsRowProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-6 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0 max-w-[60ch]">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="block text-sm font-medium text-[#F1F1F1]">
            {label}
          </label>
        ) : (
          <p className="text-sm font-medium text-[#F1F1F1]">{label}</p>
        )}
        {description && (
          <p className="mt-0.5 text-xs leading-relaxed text-[#A3A3A3]">{description}</p>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

interface SettingsSwitchProps {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  label: string;
}

export function SettingsSwitch({
  checked,
  onChange,
  disabled = false,
  label,
}: SettingsSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#030303] disabled:opacity-45 disabled:cursor-not-allowed ${
        checked
          ? "border-white bg-white"
          : "border-white/15 bg-[#1F1F1F] hover:border-white/30"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full transition-transform duration-150 ${
          checked ? "translate-x-[22px] bg-[#030303]" : "translate-x-[3px] bg-[#A3A3A3]"
        }`}
      />
    </button>
  );
}

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
}

interface SettingsSegmentedProps<T extends string | number> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}

export function SettingsSegmented<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
}: SettingsSegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap items-center rounded-lg border border-white/10 bg-[#0F0F0F] p-1 gap-0.5"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
              active
                ? "bg-white text-[#030303]"
                : "text-[#A3A3A3] hover:text-white hover:bg-white/[0.06]"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface SettingsStatusNoteProps {
  tone?: "neutral" | "success" | "error";
  children: React.ReactNode;
  onDismiss?: () => void;
}

export function SettingsStatusNote({
  tone = "neutral",
  children,
  onDismiss,
}: SettingsStatusNoteProps) {
  const styles =
    tone === "success"
      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
      : tone === "error"
      ? "border-rose-500/25 bg-rose-500/10 text-rose-200"
      : "border-white/10 bg-[#0F0F0F] text-[#E5E5E5]";

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${styles}`}
    >
      <div className="flex items-start gap-2 min-w-0">
        {tone === "success" && (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
        )}
        {tone === "error" && (
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
        )}
        <div className="min-w-0">{children}</div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="shrink-0 rounded p-0.5 text-current/60 hover:text-current transition-colors"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? "Copied" : label}
      className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#D4D4D4] hover:border-white/25 hover:text-white transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 shrink-0"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-emerald-400" />
          Copied
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" />
          {label}
        </>
      )}
    </button>
  );
}

export function SettingsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="max-w-3xl divide-y divide-white/[0.08]">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="py-6 first:pt-1 space-y-2.5">
          <div className="h-4 w-40 rounded bg-white/[0.08] animate-pulse" />
          <div className="h-3 w-72 max-w-full rounded bg-white/[0.05] animate-pulse" />
          <div className="mt-3 h-10 w-full rounded-lg bg-[#0F0F0F] animate-pulse" />
        </div>
      ))}
    </div>
  );
}

export const settingsInputClass =
  "w-full rounded-lg border border-white/12 bg-[#0F0F0F] px-3 py-2 text-xs text-white placeholder-[#737373] transition-colors duration-150 hover:border-white/20 focus:border-white/40 focus:outline-none focus:ring-2 focus:ring-white/10";

export const settingsPrimaryBtnClass =
  "inline-flex items-center justify-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] transition-colors duration-150 hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#030303] disabled:opacity-40 disabled:cursor-not-allowed";

export const settingsSecondaryBtnClass =
  "inline-flex items-center justify-center gap-1.5 rounded-full border border-white/15 bg-white/[0.03] px-4 py-2 text-xs font-medium text-white transition-colors duration-150 hover:border-white/30 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-40 disabled:cursor-not-allowed";
