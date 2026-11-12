import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDuration(hours: number): string {
  if (hours < 1) {
    const mins = Math.round(hours * 60);
    return `${mins}m`;
  }
  const wholeHours = Math.floor(hours);
  const remainingMins = Math.round((hours - wholeHours) * 60);
  if (remainingMins === 0) return `${wholeHours}h`;
  return `${wholeHours}h ${remainingMins}m`;
}

export function formatNumber(num: number): string {
  return new Intl.NumberFormat().format(num);
}
