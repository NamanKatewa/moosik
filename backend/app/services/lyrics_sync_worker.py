import json
import os
import platform
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

BREAK_GAP_MS = 5000

_MODEL_LOAD_LOCK = threading.Lock()
_DEMUCS_MODELS: Dict[str, Any] = {}
_STABLE_MODELS: Dict[str, Any] = {}
_FASTER_MODELS: Dict[str, Any] = {}


def find_ffmpeg_bin(explicit_bin: Optional[str] = None) -> str:
    if explicit_bin and Path(explicit_bin).exists():
        return explicit_bin
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg  # type: ignore

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        pass
    if sys.platform == "win32":
        win_fallback = r"C:\ffmpeg\bin\ffmpeg.exe"
        if Path(win_fallback).exists():
            return win_fallback
    return "ffmpeg"


def run_ffmpeg(args: List[str], ffmpeg_bin: Optional[str] = None) -> None:
    exe = find_ffmpeg_bin(ffmpeg_bin)
    kwargs: Dict[str, Any] = {"capture_output": True, "text": True}
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run([exe, "-y", "-hide_banner", "-loglevel", "error", *args], **kwargs)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg failed: {proc.stderr.strip()}")


def _normalize_token(tok: str) -> str:
    return re.sub(r"[^\w']", "", tok.lower())


def _map_words_to_lines(
    original_lines: List[str],
    aligned_words: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    clean_lines = [ln.strip() for ln in original_lines if ln.strip()]
    if not clean_lines or not aligned_words:
        return []

    output_lines: List[Dict[str, Any]] = []
    w_idx = 0
    total_w = len(aligned_words)

    for line_text in clean_lines:
        raw_tokens = line_text.split()
        line_parts: List[Dict[str, Any]] = []
        for t_idx, tok in enumerate(raw_tokens):
            if w_idx >= total_w:
                break
            suffix = " " if t_idx < len(raw_tokens) - 1 else ""
            norm_tok = _normalize_token(tok)
            if not norm_tok:
                if line_parts:
                    prev = line_parts[-1]
                    line_parts.append(
                        {
                            "text": tok + suffix,
                            "start_ms": prev["end_ms"],
                            "end_ms": prev["end_ms"],
                            "is_background": False,
                        }
                    )
                continue

            matched = aligned_words[w_idx]
            best_offset = 0
            if _normalize_token(matched["word"]) != norm_tok:
                for offset in range(1, min(4, total_w - w_idx)):
                    if _normalize_token(aligned_words[w_idx + offset]["word"]) == norm_tok:
                        best_offset = offset
                        matched = aligned_words[w_idx + offset]
                        break

            w_idx += best_offset + 1
            start_ms = max(0, int(round(matched["start_ms"])))
            end_ms = max(start_ms + 40, int(round(matched["end_ms"])))
            line_parts.append(
                {
                    "text": tok + suffix,
                    "start_ms": start_ms,
                    "end_ms": end_ms,
                    "is_background": False,
                }
            )

        if line_parts:
            output_lines.append(
                {
                    "text": line_text,
                    "start_ms": line_parts[0]["start_ms"],
                    "end_ms": line_parts[-1]["end_ms"],
                    "parts": line_parts,
                    "agent": None,
                    "is_instrumental": False,
                }
            )

    return output_lines


def _trim_leading_gaps(synced_lines: List[Dict[str, Any]], audio_wav_16k: Path) -> List[Dict[str, Any]]:
    import numpy as np
    import soundfile as sf

    if not synced_lines:
        return synced_lines
    try:
        audio_np, sr = sf.read(str(audio_wav_16k), dtype="float32")
        if audio_np.ndim > 1:
            audio_np = audio_np.mean(axis=1)
    except Exception:
        return synced_lines

    frame_len = max(1, int(sr * 0.02))
    for ln in synced_lines:
        parts = ln.get("parts") or []
        if not parts:
            continue
        for idx, p in enumerate(parts):
            s_ms = int(p["start_ms"])
            e_ms = int(p["end_ms"])
            if (e_ms - s_ms) < 750 and idx > 0:
                continue
            s_idx = max(0, int((s_ms / 1000.0) * sr))
            e_idx = min(len(audio_np), int((e_ms / 1000.0) * sr))
            if e_idx - s_idx < frame_len * 4:
                continue
            seg = audio_np[s_idx:e_idx]
            n_frames = len(seg) // frame_len
            if n_frames < 4:
                continue
            frames = seg[: n_frames * frame_len].reshape(n_frames, frame_len)
            rms = np.sqrt(np.mean(frames * frames, axis=1))
            peak = float(np.max(rms))
            if peak < 0.005:
                continue
            thresh = max(peak * 0.18, 0.008)
            active = np.where(rms >= thresh)[0]
            if len(active) == 0:
                continue
            first_active = int(active[0])
            if first_active >= 3:
                new_start = s_ms + max(0, first_active * 20 - 40)
                if new_start < e_ms - 80:
                    p["start_ms"] = new_start
        ln["start_ms"] = parts[0]["start_ms"]
        ln["end_ms"] = parts[-1]["end_ms"]
    return synced_lines


def _distribute_parts_in_span(ln: Dict[str, Any], new_s: int, new_e: int) -> None:
    parts = ln.get("parts") or []
    new_s = max(0, int(new_s))
    new_e = max(new_s + 250, int(new_e))
    ln["start_ms"] = new_s
    ln["end_ms"] = new_e
    if not parts:
        return
    weights = [max(1, len(str(p.get("text") or "").strip())) for p in parts]
    total_w = max(1, sum(weights))
    span = float(new_e - new_s)
    cur = float(new_s)
    for idx, (p, w) in enumerate(zip(parts, weights)):
        p["start_ms"] = int(round(cur))
        cur += (w / total_w) * span
        p["end_ms"] = new_e if idx == len(parts) - 1 else max(p["start_ms"] + 40, int(round(cur)))


def _repair_collapsed_lines_from_baseline(
    synced_lines: List[Dict[str, Any]],
    baseline_lines: Optional[List[Dict[str, Any]]],
    vocals_wav_16k: Optional[Path] = None,
) -> List[Dict[str, Any]]:
    if not synced_lines:
        return synced_lines

    ref_clean = [
        bl for bl in (baseline_lines or [])
        if str(bl.get("text") or "").strip() and not bl.get("is_instrumental")
    ]
    n = len(synced_lines)
    ref_starts: List[Optional[int]] = [None] * n
    ref_ends: List[Optional[int]] = [None] * n

    if ref_clean and len(ref_clean) == n:
        for i, bl in enumerate(ref_clean):
            rs = bl.get("start_ms")
            re_ = bl.get("end_ms")
            if rs is not None and (re_ is None or int(re_) <= int(rs)):
                nxt_s = ref_clean[i + 1].get("start_ms") if i + 1 < n else None
                re_ = int(nxt_s) if (nxt_s is not None and int(nxt_s) > int(rs) + 250) else int(rs) + 3000
            ref_starts[i] = int(rs) if rs is not None else None
            ref_ends[i] = int(re_) if re_ is not None else None
    elif ref_clean:
        r_cursor = 0
        for i, ln in enumerate(synced_lines):
            norm_ln = _normalize_token(str(ln.get("text") or ""))
            for r_idx in range(r_cursor, len(ref_clean)):
                if _normalize_token(str(ref_clean[r_idx].get("text") or "")) == norm_ln:
                    rs = ref_clean[r_idx].get("start_ms")
                    re_ = ref_clean[r_idx].get("end_ms")
                    if rs is not None and (re_ is None or int(re_) <= int(rs)):
                        nxt_s = ref_clean[r_idx + 1].get("start_ms") if r_idx + 1 < len(ref_clean) else None
                        re_ = int(nxt_s) if (nxt_s is not None and int(nxt_s) > int(rs) + 250) else int(rs) + 3000
                    ref_starts[i] = int(rs) if rs is not None else None
                    ref_ends[i] = int(re_) if re_ is not None else None
                    r_cursor = r_idx + 1
                    break

    def _is_collapsed(idx: int) -> bool:
        ln = synced_lines[idx]
        s = int(ln["start_ms"])
        e = int(ln["end_ms"])
        if (e - s) < 300:
            return True
        if idx + 1 < n and abs(int(synced_lines[idx + 1]["start_ms"]) - s) < 80:
            return True
        if idx > 0 and abs(int(synced_lines[idx - 1]["start_ms"]) - s) < 80:
            return True
        return False

    collapsed = [_is_collapsed(i) for i in range(n)]
    if not any(collapsed):
        return synced_lines

    healthy = [i for i in range(n) if not collapsed[i]]
    anchors_with_ref = [
        i for i in healthy
        if ref_starts[i] is not None and ref_ends[i] is not None
    ]

    i = 0
    while i < n:
        if not collapsed[i]:
            i += 1
            continue
        run_start = i
        while i < n and collapsed[i]:
            i += 1
        run_end = i - 1

        next_healthy = next((a for a in healthy if a > run_end), None)
        prev_healthy = next((a for a in reversed(healthy) if a < run_start), None)
        lower_bound = int(synced_lines[prev_healthy]["end_ms"]) if prev_healthy is not None else 0
        upper_bound = int(synced_lines[next_healthy]["start_ms"]) if next_healthy is not None else None

        next_ref_anchor = next((a for a in anchors_with_ref if a > run_end), None)
        prev_ref_anchor = next((a for a in reversed(anchors_with_ref) if a < run_start), None)
        ref_anchor = next_ref_anchor if next_ref_anchor is not None else prev_ref_anchor

        if ref_anchor is not None and all(ref_starts[k] is not None and ref_ends[k] is not None for k in range(run_start, run_end + 1)):
            delta = int(synced_lines[ref_anchor]["start_ms"]) - int(ref_starts[ref_anchor])  # type: ignore[arg-type]
            for k in range(run_start, run_end + 1):
                rs, re_ = ref_starts[k], ref_ends[k]
                new_s = max(lower_bound, int(rs) + delta)  # type: ignore[arg-type]
                new_e = max(new_s + 250, int(re_) + delta)  # type: ignore[arg-type]
                if upper_bound is not None:
                    new_e = min(new_e, upper_bound)
                    if new_s >= new_e:
                        new_s = max(lower_bound, new_e - 250)
                lower_bound = new_e
                _distribute_parts_in_span(synced_lines[k], new_s, new_e)
        elif upper_bound is not None and upper_bound > lower_bound + (run_end - run_start + 1) * 400:
            est_span = (run_end - run_start + 1) * 2500
            win_start = max(lower_bound, upper_bound - est_span)
            win_end = upper_bound
            line_weights = [max(4, len(str(synced_lines[k].get("text") or "").strip())) for k in range(run_start, run_end + 1)]
            total_lw = max(1, sum(line_weights))
            cur_t = float(win_start)
            total_span = float(win_end - win_start)
            for k, lw in zip(range(run_start, run_end + 1), line_weights):
                dur_l = (lw / total_lw) * total_span
                new_s = int(round(cur_t))
                cur_t += dur_l
                new_e = max(new_s + 250, int(round(cur_t)))
                _distribute_parts_in_span(synced_lines[k], new_s, min(upper_bound, new_e))

    return synced_lines


def _insert_break_indicators(synced_lines: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    if not synced_lines:
        return synced_lines
    out: List[Dict[str, Any]] = []
    for i, ln in enumerate(synced_lines):
        if i > 0:
            prev_end = int(synced_lines[i - 1]["end_ms"])
            cur_start = int(ln["start_ms"])
            if cur_start - prev_end >= BREAK_GAP_MS:
                out.append(
                    {
                        "text": "• • •",
                        "start_ms": prev_end,
                        "end_ms": cur_start,
                        "parts": None,
                        "agent": None,
                        "is_instrumental": True,
                    }
                )
        out.append(ln)
    return out


def _build_align_segments(
    lines: List[str],
    baseline_lines: Optional[List[Dict[str, Any]]],
) -> Optional[List[Dict[str, Any]]]:
    if not baseline_lines:
        return None
    clean_lines = [ln.strip() for ln in lines if ln.strip()]
    raw_items: List[Tuple[int, Optional[int], str]] = []
    for bl in baseline_lines:
        txt = str(bl.get("text") or "").strip()
        if not txt or bl.get("is_instrumental"):
            continue
        s_ms = bl.get("start_ms")
        if s_ms is None:
            return None
        e_ms = bl.get("end_ms")
        raw_items.append((max(0, int(s_ms)), int(e_ms) if e_ms is not None else None, txt))

    if len(raw_items) != len(clean_lines):
        return None

    segments: List[Dict[str, Any]] = []
    prev_end_ms = 0
    for i, (s_ms, e_ms, txt) in enumerate(raw_items):
        s_ms = max(prev_end_ms, s_ms)
        next_s = raw_items[i + 1][0] if i + 1 < len(raw_items) else None
        if e_ms is None or e_ms <= s_ms:
            e_ms = next_s if (next_s is not None and next_s > s_ms + 250) else s_ms + 4500
        elif next_s is not None and e_ms > next_s and next_s > s_ms + 250:
            e_ms = next_s
        if e_ms <= s_ms:
            e_ms = s_ms + 250
        prev_end_ms = e_ms
        segments.append(
            {
                "start": float(s_ms) / 1000.0,
                "end": float(e_ms) / 1000.0,
                "text": txt,
            }
        )
    return segments


def _isolate_vocals_16k(
    playable_path: Path,
    out_wav_16k: Path,
    tmp_dir: Path,
    demucs_device: str,
    ffmpeg_bin: Optional[str] = None,
) -> None:
    import numpy as np
    import soundfile as sf
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    with _MODEL_LOAD_LOCK:
        if demucs_device not in _DEMUCS_MODELS:
            m = get_model("htdemucs").to(demucs_device).eval()
            _DEMUCS_MODELS[demucs_device] = m
        model = _DEMUCS_MODELS[demucs_device]

    stereo_44k = tmp_dir / "stereo_44k.wav"
    run_ffmpeg(["-i", str(playable_path), "-ac", "2", "-ar", str(model.samplerate), str(stereo_44k)], ffmpeg_bin=ffmpeg_bin)

    audio_np, sr = sf.read(str(stereo_44k), dtype="float32")
    if audio_np.ndim == 1:
        audio_np = np.stack([audio_np, audio_np], axis=1)
    wav_tensor = torch.from_numpy(audio_np.T).unsqueeze(0)

    ref = wav_tensor.mean(0)
    wav_norm = (wav_tensor - ref.mean()) / (ref.std() + 1e-8)

    with torch.no_grad():
        if demucs_device == "cpu":
            torch.set_num_threads(max(1, (os.cpu_count() or 4) // 2))
        sources = apply_model(
            model,
            wav_norm,
            device=demucs_device,
            shifts=0 if demucs_device == "cpu" else 1,
            split=True,
            overlap=0.1 if demucs_device == "cpu" else 0.25,
            progress=False,
        )
    sources = sources * (ref.std() + 1e-8) + ref.mean()
    vocals_idx = model.sources.index("vocals")
    vocals_tensor = sources[0, vocals_idx].cpu().numpy()

    vocals_44k = tmp_dir / "vocals_44k.wav"
    sf.write(str(vocals_44k), vocals_tensor.T, sr)
    run_ffmpeg(["-i", str(vocals_44k), "-ac", "1", "-ar", "16000", str(out_wav_16k)], ffmpeg_bin=ffmpeg_bin)


def run_ml_alignment(payload: Dict[str, Any]) -> Dict[str, Any]:
    import soundfile as sf
    import stable_whisper
    import torch

    playable_path = Path(payload["playable_path"])
    tmp_dir = Path(payload["tmp_dir"])
    lines: List[str] = payload["lines"]
    baseline_lines: Optional[List[Dict[str, Any]]] = payload.get("baseline_lines")
    lang: Optional[str] = payload.get("language")
    ffmpeg_bin: Optional[str] = payload.get("ffmpeg_bin")

    has_cuda = torch.cuda.is_available()
    has_mps = bool(
        sys.platform == "darwin"
        and getattr(torch.backends, "mps", None) is not None
        and torch.backends.mps.is_available()
    )
    whisper_device = "cuda" if has_cuda else "cpu"
    demucs_device = "cuda" if has_cuda else ("mps" if has_mps else "cpu")

    vocals_16k = tmp_dir / "vocals_16k.wav"
    _isolate_vocals_16k(playable_path, vocals_16k, tmp_dir, demucs_device, ffmpeg_bin=ffmpeg_bin)

    if whisper_device == "cpu":
        with _MODEL_LOAD_LOCK:
            if "cpu:int8" not in _FASTER_MODELS:
                _FASTER_MODELS["cpu:int8"] = stable_whisper.load_faster_whisper(
                    "base", device="cpu", compute_type="int8"
                )
            model = _FASTER_MODELS["cpu:int8"]
    else:
        with _MODEL_LOAD_LOCK:
            if "cuda" not in _STABLE_MODELS:
                _STABLE_MODELS["cuda"] = stable_whisper.load_model("base", device="cuda")
            model = _STABLE_MODELS["cuda"]

    if not lang or len(lang) != 2:
        try:
            if whisper_device == "cpu":
                audio_arr, _ = sf.read(str(vocals_16k), dtype="float32")
                if audio_arr.ndim > 1:
                    audio_arr = audio_arr.mean(axis=1)
                detected, _, _ = model.detect_language(audio_arr[: 16000 * 30])
                lang = detected or "en"
            else:
                import whisper

                audio_arr = whisper.load_audio(str(vocals_16k))
                mel = whisper.log_mel_spectrogram(
                    whisper.pad_or_trim(audio_arr), n_mels=model.dims.n_mels
                ).to(model.device)
                _, probs = model.detect_language(mel)
                lang = max(probs, key=probs.get)
        except Exception:
            lang = "en"

    plain_text = "\n".join(ln.strip() for ln in lines if ln.strip())
    segments = _build_align_segments(lines, baseline_lines)
    result = None
    if segments is not None:
        try:
            result = model.align_words(
                str(vocals_16k),
                segments,
                language=lang,
                vad=True,
                vad_threshold=0.35,
                suppress_silence=True,
                verbose=False,
            )
        except Exception:
            result = None
    if result is None:
        result = model.align(
            str(vocals_16k),
            plain_text,
            language=lang,
            vad=True,
            vad_threshold=0.35,
            suppress_silence=True,
            nonspeech_skip=3.0,
            max_word_dur=2.0,
            verbose=False,
        )

    aligned_words: List[Dict[str, Any]] = []
    for seg in result.segments:
        for w in getattr(seg, "words", []) or []:
            word_str = (getattr(w, "word", "") or "").strip()
            if not word_str:
                continue
            aligned_words.append(
                {
                    "word": word_str,
                    "start_ms": float(w.start) * 1000.0,
                    "end_ms": float(w.end) * 1000.0,
                }
            )

    synced = _map_words_to_lines(lines, aligned_words)
    synced = _trim_leading_gaps(synced, vocals_16k)
    synced = _repair_collapsed_lines_from_baseline(synced, baseline_lines, vocals_16k)
    synced = _insert_break_indicators(synced)
    return {"synced": synced, "language": lang, "device": demucs_device}


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(2)
    in_path = Path(sys.argv[1])
    out_path = Path(sys.argv[2])
    data = json.loads(in_path.read_text(encoding="utf-8"))
    out = run_ml_alignment(data)
    out_path.write_text(json.dumps(out), encoding="utf-8")
