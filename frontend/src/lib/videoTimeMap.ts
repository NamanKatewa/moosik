export interface VideoAlignmentSegment {
  song_start_ms: number;
  song_end_ms: number;
  mv_start_ms: number;
  mv_end_ms: number;
  offset_ms: number;
  confidence: number;
}

/**
 * Map a music video playback timestamp (ms) to the corresponding studio song timestamp (ms).
 * During mid-song skits/pauses between segments, holds at the previous segment's end
 * so upcoming lyrics do not appear early.
 */
export function mapMvTimeToSongTime(
  mvMs: number,
  segments?: VideoAlignmentSegment[] | null,
  fallbackOffsetMs = 0
): number {
  if (!segments || segments.length === 0) {
    return mvMs - fallbackOffsetMs;
  }

  const first = segments[0];
  if (mvMs < first.mv_start_ms) {
    return mvMs - first.offset_ms;
  }

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (mvMs >= seg.mv_start_ms && mvMs <= seg.mv_end_ms) {
      return mvMs - seg.offset_ms;
    }
    if (i + 1 < segments.length) {
      const next = segments[i + 1];
      if (mvMs > seg.mv_end_ms && mvMs < next.mv_start_ms) {
        return seg.song_end_ms;
      }
    }
  }

  const last = segments[segments.length - 1];
  return mvMs - last.offset_ms;
}

/**
 * Map a studio song timestamp (ms) to the corresponding music video timestamp (ms) for seeking.
 */
export function mapSongTimeToMvTime(
  songMs: number,
  segments?: VideoAlignmentSegment[] | null,
  fallbackOffsetMs = 0
): number {
  if (!segments || segments.length === 0) {
    return songMs + fallbackOffsetMs;
  }

  const first = segments[0];
  if (songMs < first.song_start_ms) {
    return Math.max(0, songMs + first.offset_ms);
  }

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (songMs >= seg.song_start_ms && songMs <= seg.song_end_ms) {
      return Math.max(0, songMs + seg.offset_ms);
    }
  }

  const last = segments[segments.length - 1];
  return Math.max(0, songMs + last.offset_ms);
}
