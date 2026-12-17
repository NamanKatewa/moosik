export type Rgb = { r: number; g: number; b: number };

export const DEFAULT_PRIMARY_RGB: Rgb = { r: 251, g: 191, b: 36 };
export const DEFAULT_SECONDARY_RGB: Rgb = { r: 244, g: 244, b: 245 };

/**
 * Extracts a vivid primary and distinct secondary color from raw RGBA pixel data.
 * Preserves saturation on bright colors and only lifts dark pixels to stay readable on dark surfaces.
 */
export function extractTwoColors(
  data: Uint8ClampedArray,
  fallbackPrimary: Rgb = DEFAULT_PRIMARY_RGB,
  fallbackSecondary: Rgb = DEFAULT_SECONDARY_RGB
): { primary: Rgb; secondary: Rgb; found: boolean } {
  let bestP: Rgb = fallbackPrimary;
  let bestPScore = -1;
  let bestS: Rgb = fallbackSecondary;
  let bestSScore = -1;
  let found = false;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 40) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const lum = (r + g + b) / 3 / 255;
    if (lum < 0.10 || lum > 0.96) continue;

    found = true;
    const score = sat * 0.8 + (1 - Math.abs(lum - 0.56) * 1.4) * 0.2;

    // Only lift dark pixels toward white so vivid colors keep their full saturation
    const lift = lum < 0.42 ? ((0.42 - lum) / 0.42) * 0.28 : 0;
    const adjusted: Rgb =
      lift > 0
        ? {
            r: Math.min(255, Math.round(r + (255 - r) * lift)),
            g: Math.min(255, Math.round(g + (255 - g) * lift)),
            b: Math.min(255, Math.round(b + (255 - b) * lift)),
          }
        : { r, g, b };

    if (score > bestPScore) {
      bestS = bestP;
      bestSScore = bestPScore;
      bestP = adjusted;
      bestPScore = score;
    } else if (score > bestSScore) {
      const dist =
        Math.abs(adjusted.r - bestP.r) +
        Math.abs(adjusted.g - bestP.g) +
        Math.abs(adjusted.b - bestP.b);
      if (dist > 65) {
        bestS = adjusted;
        bestSScore = score;
      }
    }
  }

  return { primary: bestP, secondary: bestS, found };
}

/**
 * Samples two colors from a live drawable source (Room WebGL canvas, Video, or Image).
 * Returns null if the source is not ready or CORS-tainted.
 */
export function sampleColorsFromSource(
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  samplerCtx: CanvasRenderingContext2D,
  size: number,
  fallbackPrimary: Rgb = DEFAULT_PRIMARY_RGB,
  fallbackSecondary: Rgb = DEFAULT_SECONDARY_RGB
): [Rgb, Rgb] | null {
  try {
    samplerCtx.clearRect(0, 0, size, size);
    samplerCtx.drawImage(source, 0, 0, size, size);
    const { data } = samplerCtx.getImageData(0, 0, size, size);
    const res = extractTwoColors(data, fallbackPrimary, fallbackSecondary);
    return res.found ? [res.primary, res.secondary] : null;
  } catch {
    return null;
  }
}
