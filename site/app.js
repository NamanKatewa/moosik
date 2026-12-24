const REPO = "NamanKatewa/moosik";
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const FALLBACK_URL = `https://github.com/${REPO}/releases/latest`;

const COMMANDS = {
  mac: {
    cmd: `curl -fsSL https://raw.githubusercontent.com/${REPO}/main/site/install.sh | bash`,
    badge: "Recommended for macOS",
    note: "Paste this into Terminal. It installs moosik and handles macOS permissions automatically so it opens right away.",
  },
  win: {
    cmd: `irm https://raw.githubusercontent.com/${REPO}/main/site/install.ps1 | iex`,
    badge: "PowerShell",
    note: "Paste this into PowerShell. It downloads and runs the Windows installer for you.",
  },
  linux: {
    cmd: `curl -fsSL https://raw.githubusercontent.com/${REPO}/main/site/install.sh | bash`,
    badge: "Terminal",
    note: "Paste this into your terminal. It downloads and sets up moosik on your system.",
  },
};

function detectOS() {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("mac")) return "mac";
  if (ua.includes("win")) return "win";
  if (ua.includes("linux")) return "linux";
  return "mac";
}

function setOS(os) {
  const info = COMMANDS[os] || COMMANDS.mac;
  document.getElementById("install-cmd").textContent = info.cmd;
  document.getElementById("install-note").textContent = info.note;
  const badge = document.getElementById("terminal-badge");
  if (badge) badge.textContent = info.badge;

  document.querySelectorAll(".os-tab").forEach((btn) => {
    const active = btn.dataset.os === os;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  document.querySelectorAll(".dl-pill").forEach((link) => {
    link.hidden = link.dataset.platform !== os;
  });
}

async function loadLatestRelease() {
  const os = detectOS();
  const downloadBtn = document.getElementById("primary-download");
  const detectedOs = document.getElementById("detected-os");
  const osLabel = os === "mac" ? "macOS" : os === "win" ? "Windows" : "Linux";
  if (detectedOs) detectedOs.textContent = osLabel;
  if (downloadBtn) downloadBtn.href = os === "mac" ? "#install" : FALLBACK_URL;
  setOS(os);

  try {
    const res = await fetch(LATEST_RELEASE_API);
    if (!res.ok) return;
    const release = await res.json();
    const assets = Array.isArray(release.assets) ? release.assets : [];

    document.querySelectorAll(".dl-pill").forEach((link) => {
      const match = link.dataset.asset;
      const asset = assets.find((a) => a.name === match || a.name.endsWith(match));
      link.href = asset ? asset.browser_download_url : release.html_url || FALLBACK_URL;
    });

    if (downloadBtn && os !== "mac") {
      const preferred =
        os === "win"
          ? assets.find((a) => a.name === "moosik-Setup.exe")
          : assets.find((a) => a.name.endsWith(".AppImage"));

      if (preferred) {
        downloadBtn.href = preferred.browser_download_url;
      }
    }
  } catch {
    // Keep fallback GitHub Releases URLs if rate-limited or offline.
  }
}

document.querySelectorAll(".os-tab").forEach((btn) => {
  btn.addEventListener("click", () => setOS(btn.dataset.os));
});

document.getElementById("copy-cmd").addEventListener("click", async () => {
  const cmd = document.getElementById("install-cmd").textContent;
  const btn = document.getElementById("copy-cmd");
  try {
    await navigator.clipboard.writeText(cmd);
    btn.textContent = "Copied";
    setTimeout(() => {
      btn.textContent = "Copy";
    }, 1500);
  } catch {
    btn.textContent = "Copy failed";
  }
});

loadLatestRelease();

// Kawarp-style flowing audio-reactive backdrop synced to hero.mp4 (works even when muted via GainNode)
(() => {
  const canvas = document.getElementById("reactive-bg");
  const video = document.getElementById("hero-video");
  const toggle = document.getElementById("sound-toggle");
  if (!canvas || !video) return;

  const ctx = canvas.getContext("2d");
  let w = 0;
  let h = 0;
  let t = 0;
  let audioCtx = null;
  let analyser = null;
  let gainNode = null;
  let freqData = null;
  let isMuted = true;

  function resize() {
    // Low-res canvas + GPU bilinear scaling gives a smooth soft backdrop with near-zero GPU cost
    w = canvas.width = Math.max(120, Math.min(240, Math.floor(window.innerWidth * 0.18)));
    h = canvas.height = Math.max(80, Math.min(160, Math.floor(window.innerHeight * 0.18)));
  }
  window.addEventListener("resize", resize);
  resize();

  function ensureAudio() {
    if (audioCtx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    audioCtx = new AudioCtx();
    const source = audioCtx.createMediaElementSource(video);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.82;
    gainNode = audioCtx.createGain();
    gainNode.gain.value = isMuted ? 0 : 1;
    // Keep video unmuted internally once AudioContext owns output so analyser always gets live audio
    video.muted = false;
    source.connect(analyser);
    analyser.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    freqData = new Uint8Array(analyser.frequencyBinCount);
  }

  const ICON_PLAY =
    '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
  const ICON_UNMUTED =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  const ICON_MUTED =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';

  function updateIcon() {
    if (!toggle) return;
    if (video.paused) {
      toggle.innerHTML = ICON_PLAY;
      toggle.classList.add("is-paused");
      toggle.classList.remove("is-muted");
      toggle.setAttribute("aria-label", "Play video with sound");
      toggle.title = "Play video";
      return;
    }
    toggle.classList.remove("is-paused");
    toggle.innerHTML = isMuted ? ICON_MUTED : ICON_UNMUTED;
    toggle.classList.toggle("is-muted", isMuted);
    toggle.setAttribute("aria-label", isMuted ? "Unmute video" : "Mute video");
    toggle.title = isMuted ? "Unmute" : "Mute";
  }

  function startPlaybackWithSound() {
    ensureAudio();
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    isMuted = false;
    if (gainNode && audioCtx) {
      gainNode.gain.setTargetAtTime(1, audioCtx.currentTime, 0.03);
    } else {
      video.muted = false;
    }
    video.play().catch(() => {});
    updateIcon();
  }

  function toggleSound() {
    if (video.paused) {
      startPlaybackWithSound();
      return;
    }
    ensureAudio();
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    isMuted = !isMuted;
    if (gainNode && audioCtx) {
      gainNode.gain.setTargetAtTime(isMuted ? 0 : 1, audioCtx.currentTime, 0.03);
    } else {
      video.muted = isMuted;
    }
    updateIcon();
  }

  // Never autoplay. Stay paused and muted until the user clicks Play.
  video.pause();
  video.muted = true;
  isMuted = true;
  updateIcon();

  video.addEventListener("play", updateIcon);
  video.addEventListener("pause", updateIcon);

  // Only pause automatically when scrolled completely out of view
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && !entry.isIntersecting && !video.paused) {
          video.pause();
        }
      },
      { threshold: 0.05 }
    );
    observer.observe(video);
  }

  if (toggle) {
    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSound();
    });
  }
  video.addEventListener("click", () => {
    if (video.paused) {
      startPlaybackWithSound();
    } else {
      video.pause();
    }
  });

  // Offscreen canvas to sample live colors from the playing video frames
  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = 8;
  sampleCanvas.height = 4;
  const sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });

  const orbs = [
    { bx: 0.25, by: 0.28, sx: 0.7, sy: 0.5, r: 0.54, color: [180, 70, 90], target: [180, 70, 90], px: [1, 1] },
    { bx: 0.75, by: 0.34, sx: -0.5, sy: 0.65, r: 0.5, color: [90, 90, 190], target: [90, 90, 190], px: [6, 1] },
    { bx: 0.48, by: 0.72, sx: 0.45, sy: -0.55, r: 0.56, color: [190, 120, 70], target: [190, 120, 70], px: [2, 2] },
    { bx: 0.65, by: 0.62, sx: -0.6, sy: -0.4, r: 0.46, color: [60, 140, 200], target: [60, 140, 200], px: [5, 2] },
  ];

  let smoothBass = 0;
  let smoothMid = 0;
  let smoothHigh = 0;
  let frameCount = 0;

  function boostSaturation(r, g, b, satMult) {
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    return [
      Math.max(0, Math.min(255, Math.round(luma + (r - luma) * satMult + 14))),
      Math.max(0, Math.min(255, Math.round(luma + (g - luma) * satMult + 14))),
      Math.max(0, Math.min(255, Math.round(luma + (b - luma) * satMult + 14))),
    ];
  }

  function sampleVideoColors() {
    if (!sampleCtx || video.readyState < 2) return;
    try {
      sampleCtx.drawImage(video, 0, 0, 8, 4);
      const data = sampleCtx.getImageData(0, 0, 8, 4).data;
      for (const o of orbs) {
        const idx = (o.px[1] * 8 + o.px[0]) * 4;
        const [r, g, b] = boostSaturation(data[idx] * 1.25, data[idx + 1] * 1.25, data[idx + 2] * 1.25, 1.75);
        o.target[0] = r;
        o.target[1] = g;
        o.target[2] = b;
      }
    } catch {
      // Ignore if video frame isn't ready
    }
  }

  let lastDrawMs = 0;

  function draw(now = 0) {
    requestAnimationFrame(draw);
    if (document.hidden) return;

    const playing = !video.paused && !video.ended;
    // Full 60fps while the video is playing (tiny canvas draws in <0.2ms); idle gently when paused
    const minInterval = playing ? 0 : 40;
    if (now - lastDrawMs < minInterval) return;
    lastDrawMs = now;

    frameCount++;
    if (playing && frameCount % 10 === 0) sampleVideoColors();

    const colorLerp = playing ? 0.09 : 0.03;
    for (const o of orbs) {
      o.color[0] += (o.target[0] - o.color[0]) * colorLerp;
      o.color[1] += (o.target[1] - o.color[1]) * colorLerp;
      o.color[2] += (o.target[2] - o.color[2]) * colorLerp;
    }

    let bass = 0;
    let mid = 0;
    let high = 0;

    if (analyser && freqData && audioCtx && audioCtx.state === "running" && playing) {
      analyser.getByteFrequencyData(freqData);
      const n = freqData.length;
      const bEnd = Math.max(1, Math.floor(n * 0.14));
      const mEnd = Math.max(bEnd + 1, Math.floor(n * 0.48));
      for (let i = 0; i < bEnd; i++) bass += freqData[i];
      for (let i = bEnd; i < mEnd; i++) mid += freqData[i];
      for (let i = mEnd; i < n; i++) high += freqData[i];
      bass /= bEnd * 255;
      mid /= (mEnd - bEnd) * 255;
      high /= (n - mEnd) * 255;
    } else {
      bass = 0.26 + 0.16 * Math.sin(t * 1.4);
      mid = 0.2 + 0.12 * Math.cos(t * 1.1);
      high = 0.14 + 0.09 * Math.sin(t * 2.3);
    }

    // Fast attack, smoother decay so kicks punch immediately without jitter
    smoothBass += (bass - smoothBass) * (bass > smoothBass ? 0.26 : 0.09);
    smoothMid += (mid - smoothMid) * (mid > smoothMid ? 0.18 : 0.08);
    smoothHigh += (high - smoothHigh) * (high > smoothHigh ? 0.22 : 0.1);

    // Calm on the title card; wakes up to full intensity when scrolled to preview or playing
    const scrollProgress = Math.min(1, Math.max(0, window.scrollY / (window.innerHeight * 0.65)));
    const wake = playing ? Math.max(0.85, scrollProgress) : 0.42 + scrollProgress * 0.58;

    t += (0.011 + smoothMid * 0.032 + smoothHigh * 0.024) * (0.75 + wake * 0.55);

    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = "screen";

    const warp = (0.08 + smoothBass * 0.26) * wake;
    const scale = 1 + (smoothBass * 0.42 + smoothHigh * 0.18) * wake;
    const alphaBase = Math.min(0.68, (0.2 + smoothBass * 0.42 + smoothMid * 0.18) * wake);

    for (let i = 0; i < orbs.length; i++) {
      const o = orbs[i];
      const cx = (o.bx + Math.sin(t * o.sx + i * 1.7) * warp) * w;
      const cy = (o.by + Math.cos(t * o.sy + i * 2.1) * warp) * h;
      const radius = o.r * Math.max(w, h) * scale;

      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      const r = Math.round(o.color[0]);
      const g = Math.round(o.color[1]);
      const b = Math.round(o.color[2]);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alphaBase.toFixed(3)})`);
      grad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${(alphaBase * 0.42).toFixed(3)})`);
      grad.addColorStop(1, "rgba(3, 3, 3, 0)");

      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    ctx.globalCompositeOperation = "source-over";
  }
  requestAnimationFrame(draw);
})();
