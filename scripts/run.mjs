import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const BACKEND_DIR = path.join(ROOT_DIR, "backend");
const FRONTEND_DIR = path.join(ROOT_DIR, "frontend");

const BACKEND_PORT = 8000;
const FRONTEND_PORT = 3000;

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const ANSI = {
  reset: useColor ? "\x1b[0m" : "",
  bold: useColor ? "\x1b[1m" : "",
  dim: useColor ? "\x1b[2m" : "",
  cyan: useColor ? "\x1b[36m" : "",
  magenta: useColor ? "\x1b[35m" : "",
  green: useColor ? "\x1b[32m" : "",
  yellow: useColor ? "\x1b[33m" : "",
  red: useColor ? "\x1b[31m" : "",
};

function logMoosik(message, color = ANSI.green) {
  console.log(`${color}${ANSI.bold}[moosik]${ANSI.reset} ${message}`);
}

function findBackendPython() {
  const candidates = [
    path.join(BACKEND_DIR, ".venv", "Scripts", "python.exe"),
    path.join(BACKEND_DIR, ".venv", "bin", "python"),
    "python",
    "python3",
  ];
  for (const candidate of candidates) {
    if (!candidate.includes(path.sep) || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return "python";
}

function findNodeExecutable() {
  if (process.release?.name === "node" && process.execPath) {
    return process.execPath;
  }
  return "node";
}

function findNextBin() {
  const nextBin = path.join(FRONTEND_DIR, "node_modules", "next", "dist", "bin", "next");
  if (!fs.existsSync(nextBin)) {
    throw new Error(
      `Next.js is not installed at ${nextBin}. Run "npm install" inside frontend/ first.`
    );
  }
  return nextBin;
}

function isPortListening(port, host) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    const done = (listening) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(350);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

async function isPortInUse(port) {
  const [v4, v6] = await Promise.all([
    isPortListening(port, "127.0.0.1"),
    isPortListening(port, "::1"),
  ]);
  return v4 || v6;
}

function isBackendHealthy() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port: BACKEND_PORT, path: "/", timeout: 500 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

function prefixStream(stream, label, color, target) {
  let buffer = "";
  const prefix = `${color}[${label}]${ANSI.reset} `;

  stream.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      target.write(`${prefix}${line}\n`);
    }
  });

  stream.on("end", () => {
    if (buffer.length > 0) {
      target.write(`${prefix}${buffer}\n`);
      buffer = "";
    }
  });
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) {
    return;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {}
    }
  }
}

function runStopScript() {
  if (process.platform === "win32") {
    logMoosik("Stopping moosik services...", ANSI.cyan);
    const psCmd = `
      $pids = @()
      foreach ($port in @(${BACKEND_PORT}, ${FRONTEND_PORT})) {
        $conns = Get-NetTCPConnection -LocalPort $port -ErrorAction SilentlyContinue
        if ($conns) { $pids += ($conns | Select-Object -ExpandProperty OwningProcess) }
      }
      $pids = $pids | Where-Object { $_ -gt 4 -and $_ -ne $PID } | Sort-Object -Unique
      foreach ($p in $pids) {
        & taskkill /PID $p /T /F 2>$null | Out-Null
      }
    `;
    spawnSync("powershell", ["-NoProfile", "-Command", psCmd], {
      cwd: ROOT_DIR,
      stdio: "ignore",
      windowsHide: true,
    });
    logMoosik("moosik stopped cleanly.");
    process.exit(0);
  }
  logMoosik("Press Ctrl+C in the running terminal to stop.", ANSI.yellow);
  process.exit(0);
}

function runTests() {
  const pythonExe = findBackendPython();
  logMoosik("Running backend unit tests...", ANSI.cyan);
  const backendRes = spawnSync(
    pythonExe,
    ["-m", "unittest", "discover", "-s", "tests", "-v"],
    {
      cwd: BACKEND_DIR,
      stdio: "inherit",
      env: { ...process.env, PYTHONPATH: BACKEND_DIR, PYTHONUNBUFFERED: "1" },
    }
  );
  if (backendRes.status !== 0) {
    process.exit(backendRes.status ?? 1);
  }

  const tscBin = path.join(FRONTEND_DIR, "node_modules", "typescript", "bin", "tsc");
  if (fs.existsSync(tscBin)) {
    logMoosik("Running frontend TypeScript typecheck...", ANSI.magenta);
    const tsRes = spawnSync(findNodeExecutable(), [tscBin, "--noEmit", "--incremental", "false"], {
      cwd: FRONTEND_DIR,
      stdio: "inherit",
    });
    if (tsRes.status !== 0) {
      process.exit(tsRes.status ?? 1);
    }
  }

  logMoosik("All backend tests and frontend typechecks passed.");
  process.exit(0);
}

async function runServices(mode) {
  const isDev = mode === "dev";
  const pythonExe = findBackendPython();
  const nodeExe = findNodeExecutable();
  const nextBin = findNextBin();

  const [backendBusy, frontendBusy] = await Promise.all([
    isPortInUse(BACKEND_PORT),
    isPortInUse(FRONTEND_PORT),
  ]);

  if (backendBusy || frontendBusy) {
    const busyPorts = [
      backendBusy ? `${BACKEND_PORT} (backend)` : null,
      frontendBusy ? `${FRONTEND_PORT} (frontend)` : null,
    ].filter(Boolean);
    logMoosik(
      `Port ${busyPorts.join(" and ")} already in use. Stop existing services first (try ".\\start.bat stop") and retry.`,
      ANSI.red
    );
    process.exit(1);
  }

  if (!isDev) {
    const buildIdPath = path.join(FRONTEND_DIR, ".next", "BUILD_ID");
    if (!fs.existsSync(buildIdPath)) {
      logMoosik("No production Next.js build found. Building frontend first...", ANSI.yellow);
      const buildRes = spawnSync(nodeExe, [nextBin, "build"], {
        cwd: FRONTEND_DIR,
        stdio: "inherit",
      });
      if (buildRes.status !== 0) {
        process.exit(buildRes.status ?? 1);
      }
    }
  }

  logMoosik(
    `Starting backend + frontend in ${isDev ? "dev (hot reload)" : "production"} mode...`
  );
  logMoosik(
    `${ANSI.dim}Frontend: http://localhost:${FRONTEND_PORT} | Backend: http://127.0.0.1:${BACKEND_PORT} | Ctrl+C to stop${ANSI.reset}`
  );

  const backendArgs = [
    "-m",
    "uvicorn",
    "app.main:app",
    "--host",
    "127.0.0.1",
    "--port",
    String(BACKEND_PORT),
    ...(isDev ? ["--reload"] : []),
  ];

  const frontendArgs = [nextBin, isDev ? "dev" : "start", "-p", String(FRONTEND_PORT)];

  const detached = process.platform !== "win32";
  const sharedEnv = {
    ...process.env,
    ...(useColor ? { FORCE_COLOR: "1" } : {}),
  };

  const backendChild = spawn(pythonExe, backendArgs, {
    cwd: BACKEND_DIR,
    detached,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...sharedEnv,
      PYTHONPATH: BACKEND_DIR,
      PYTHONUNBUFFERED: "1",
    },
  });

  const frontendChild = spawn(nodeExe, frontendArgs, {
    cwd: FRONTEND_DIR,
    detached,
    stdio: ["ignore", "pipe", "pipe"],
    env: sharedEnv,
  });

  prefixStream(backendChild.stdout, "backend", ANSI.cyan, process.stdout);
  prefixStream(backendChild.stderr, "backend", ANSI.cyan, process.stderr);
  prefixStream(frontendChild.stdout, "frontend", ANSI.magenta, process.stdout);
  prefixStream(frontendChild.stderr, "frontend", ANSI.magenta, process.stderr);

  let shuttingDown = false;
  let readinessTimer = null;

  function shutdown(exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    if (readinessTimer) clearInterval(readinessTimer);

    logMoosik("Stopping backend and frontend...", ANSI.yellow);
    killProcessTree(frontendChild);
    killProcessTree(backendChild);
    process.exit(exitCode);
  }

  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));
  process.on("SIGHUP", () => shutdown(0));
  process.on("SIGBREAK", () => shutdown(0));

  backendChild.on("error", (err) => {
    logMoosik(`Failed to launch backend (${pythonExe}): ${err.message}`, ANSI.red);
    shutdown(1);
  });

  frontendChild.on("error", (err) => {
    logMoosik(`Failed to launch frontend (${nodeExe}): ${err.message}`, ANSI.red);
    shutdown(1);
  });

  backendChild.on("exit", (code, signal) => {
    if (shuttingDown) return;
    logMoosik(
      `Backend exited unexpectedly (${signal ? `signal ${signal}` : `code ${code ?? 1}`}).`,
      ANSI.red
    );
    shutdown(code && code !== 0 ? code : 1);
  });

  frontendChild.on("exit", (code, signal) => {
    if (shuttingDown) return;
    logMoosik(
      `Frontend exited unexpectedly (${signal ? `signal ${signal}` : `code ${code ?? 1}`}).`,
      ANSI.red
    );
    shutdown(code && code !== 0 ? code : 1);
  });

  let readyAnnounced = false;
  const startedAt = Date.now();
  readinessTimer = setInterval(async () => {
    if (shuttingDown || readyAnnounced) return;
    if (Date.now() - startedAt > 60_000) {
      clearInterval(readinessTimer);
      readinessTimer = null;
      return;
    }
    const [apiOk, webOk] = await Promise.all([
      isBackendHealthy(),
      isPortInUse(FRONTEND_PORT),
    ]);
    if (apiOk && webOk && !shuttingDown && !readyAnnounced) {
      readyAnnounced = true;
      clearInterval(readinessTimer);
      readinessTimer = null;
      logMoosik(
        `Ready -> App: http://localhost:${FRONTEND_PORT} | API: http://127.0.0.1:${BACKEND_PORT}/docs`
      );
    }
  }, 500);
}

const command = (process.argv[2] || "dev").toLowerCase();

if (command === "dev" || command === "start") {
  runServices(command).catch((err) => {
    logMoosik(err.message, ANSI.red);
    process.exit(1);
  });
} else if (command === "stop") {
  runStopScript();
} else if (command === "test") {
  runTests();
} else {
  console.error(`Unknown command "${command}". Expected one of: dev, start, test, stop.`);
  process.exit(1);
}
