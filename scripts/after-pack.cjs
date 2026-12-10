const fs = require("fs");
const path = require("path");

exports.default = async function afterPack(context) {
  const projectDir = context.packager.projectDir;
  const resourcesDir = path.join(context.appOutDir, "resources");
  for (const name of ["frontend", "backend"]) {
    const src = path.join(projectDir, "release-resources", name);
    const dest = path.join(resourcesDir, name);
    if (!fs.existsSync(src) || !fs.existsSync(dest)) continue;
    // electron-builder may omit node_modules from extraResources; ensure full payload is present.
    copyMissing(src, dest);
  }
};

function copyMissing(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyMissing(path.join(src, entry), path.join(dest, entry));
    }
    return;
  }
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}
