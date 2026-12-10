import { spawnSync } from "node:child_process";
import fs from "node:fs";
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
    if (!candidate.includes(path.sep) || fs.existsSync(candidate)) return candidate;
  }
  return "python";
}

function findNodeExecutable() {
  if (process.release?.name === "node" && process.execPath) return process.execPath;
  return "node";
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
  if (backendRes.status !== 0) process.exit(backendRes.status ?? 1);

  const tscBin = path.join(FRONTEND_DIR, "node_modules", "typescript", "bin", "tsc");
  if (fs.existsSync(tscBin)) {
    logMoosik("Running frontend TypeScript typecheck...", ANSI.magenta);
    const tsRes = spawnSync(findNodeExecutable(), [tscBin, "--noEmit", "--incremental", "false"], {
      cwd: FRONTEND_DIR,
      stdio: "inherit",
    });
    if (tsRes.status !== 0) process.exit(tsRes.status ?? 1);
  }

  logMoosik("All backend tests and frontend typechecks passed.");
  process.exit(0);
}

const command = (process.argv[2] || "desktop").toLowerCase();

if (command === "desktop") {
  const result = spawnSync(findNodeExecutable(), [path.join(ROOT_DIR, "scripts", "desktop.mjs"), "dev"], {
    cwd: ROOT_DIR,
    stdio: "inherit",
  });
  process.exit(result.status ?? 1);
} else if (command === "stop") {
  runStopScript();
} else if (command === "test") {
  runTests();
} else {
  console.error(`Unknown command "${command}". Expected one of: desktop, test, stop.`);
  process.exit(1);
}
