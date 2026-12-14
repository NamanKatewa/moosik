import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (exe, args, cwd = root, env = process.env) => {
  const result = spawnSync(exe, args, { cwd, env, stdio: "inherit", shell: process.platform === "win32" && ["npm", "npx"].includes(exe) });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
const command = process.argv[2] || "dev";

function isPortListening(port, host) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    const done = (listening) => { socket.removeAllListeners(); socket.destroy(); resolve(listening); };
    socket.setTimeout(350);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}
async function isPortInUse(port) {
  const [v4, v6] = await Promise.all([isPortListening(port, "127.0.0.1"), isPortListening(port, "::1")]);
  return v4 || v6;
}

if (command === "dev") {
  const backendBusy = await isPortInUse(8000);
  const frontendBusy = await isPortInUse(3000);
  if (backendBusy || frontendBusy) {
    const busy = [backendBusy ? "8000 (backend)" : null, frontendBusy ? "3000 (frontend)" : null].filter(Boolean).join(" and ");
    console.error(`[moosik] Port ${busy} is already in use. Stop existing services first (run ".\\start.bat stop") and retry.`);
    process.exit(1);
  }

  const pythonPath = process.platform === "win32" ? path.join(root, "backend", ".venv", "Scripts", "python.exe") : path.join(root, "backend", ".venv", "bin", "python");
  const backend = spawn(fs.existsSync(pythonPath) ? pythonPath : "python", ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000", "--reload", "--reload-dir", "app"], { cwd: path.join(root, "backend"), env: { ...process.env, PYTHONPATH: path.join(root, "backend"), PYTHONUNBUFFERED: "1", MOOSIK_PORT: "8000" }, stdio: "inherit", detached: process.platform !== "win32" });
  const frontend = spawn("npm", ["run", "dev"], { cwd: path.join(root, "frontend"), stdio: "inherit", shell: process.platform === "win32", detached: process.platform !== "win32" });
  const wait = (url, attempts = 150) => new Promise((resolve, reject) => {
    const poll = () => fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`Service returned ${response.status}`);
      })
      .then(resolve)
      .catch(() => attempts-- > 0 ? setTimeout(poll, 400) : reject(new Error(`Timed out waiting for ${url}`)));
    poll();
  });
  let electron;
  const stop = () => {
    for (const child of [electron, frontend, backend]) {
      if (!child?.pid || child.exitCode !== null) continue;
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      } else {
        try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGTERM"); }
      }
    }
  };
  try {
    await Promise.all([wait("http://127.0.0.1:8000/health"), wait("http://127.0.0.1:3000/")]);
    electron = spawn("npx", ["electron", "."], { cwd: root, stdio: "inherit", shell: process.platform === "win32", detached: process.platform !== "win32" });
  } catch (error) {
    stop();
    console.error(error.message);
    process.exit(1);
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  electron.on("exit", (code) => { stop(); process.exit(code ?? 0); });
} else if (command === "package" || command === "release") {
  const python = process.platform === "win32"
    ? path.join(root, "backend", ".venv", "Scripts", "python.exe")
    : path.join(root, "backend", ".venv", "bin", "python");
  run(fs.existsSync(python) ? python : "python", [path.join(root, "scripts", "prepare-icons.py")]);
  if (command === "release" && process.env.GITHUB_REF_NAME) {
    const version = process.env.GITHUB_REF_NAME.replace(/^v/, "");
    run("npm", ["version", version, "--no-git-tag-version", "--allow-same-version"]);
  }
  const stage = path.join(root, "release-resources");
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(path.join(stage, "backend"), { recursive: true });
  fs.mkdirSync(path.join(stage, "frontend"), { recursive: true });
  run(fs.existsSync(python) ? python : "python", ["build_backend.py"], path.join(root, "backend"));
  run("npm", ["run", "build"], path.join(root, "frontend"));
  fs.cpSync(path.join(root, "backend", "dist_bundle", "moosik-backend"), path.join(stage, "backend", "moosik-backend"), { recursive: true });
  const standalone = path.join(root, "frontend", ".next", "standalone");
  fs.cpSync(standalone, path.join(stage, "frontend"), { recursive: true });
  fs.cpSync(path.join(root, "frontend", ".next", "static"), path.join(stage, "frontend", ".next", "static"), { recursive: true });
  const publicDir = path.join(root, "frontend", "public");
  if (fs.existsSync(publicDir)) fs.cpSync(publicDir, path.join(stage, "frontend", "public"), { recursive: true });
  run("npx", ["electron-builder", ...(command === "release" ? ["--publish", "always"] : [])]);
} else {
  console.error(`Unknown desktop command "${command}". Expected dev, package, or release.`);
  process.exit(2);
}
