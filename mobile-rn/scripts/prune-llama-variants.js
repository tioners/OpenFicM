#!/usr/bin/env node
/**
 * Prunes llama.rn's multi-variant native libraries down to the two that this
 * app can actually use, and removes the Hexagon/OpenCL payload that is dead
 * weight because app.json sets `enableOpenCLAndHexagon: false`.
 *
 * llama.rn ships seven complete llama.cpp builds per ABI, one per ARM CPU
 * feature set, and picks one at runtime via /proc/cpuinfo. That costs ~70 MB.
 * This app only uses embedding + rerank on CPU, so keeping the best-performing
 * variant plus the generic fallback is enough:
 *
 *   librnllama.so                      generic   - runs on any arm64 device
 *   librnllama_v8_2_dotprod_i8mm.so    fastest   - ARMv8.2 dotprod + i8mm
 *
 * Removing a prebuilt .so also makes llama.rn's CMakeLists skip the matching
 * JNI shim (it checks for the prebuilt before defining the target), and
 * RNLlama.java falls through its tryLoadLibrary chain on failure, so no
 * native or Java source changes are required.
 *
 * Runs as a postinstall hook so `npm ci` cannot silently restore the bloat.
 */

const fs = require("fs");
const path = require("path");

const projectRoot = path.resolve(__dirname, "..");
const llamaRoot = path.join(projectRoot, "node_modules", "llama.rn");
const jniLibsRoot = path.join(llamaRoot, "android", "src", "main", "jniLibs");
const htpSourceRoot = path.join(llamaRoot, "bin");
const appAssetsRoot = path.join(
  projectRoot,
  "android",
  "app",
  "src",
  "main",
  "assets",
);

const KEEP_VARIANTS = new Set([
  "librnllama.so",
  "librnllama_v8_2_dotprod_i8mm.so",
]);

function removePath(target) {
  if (!fs.existsSync(target)) return false;
  fs.rmSync(target, { recursive: true, force: true });
  return true;
}

function pruneNativeLibraries() {
  if (!fs.existsSync(jniLibsRoot)) {
    console.warn(
      "prune-llama-variants: llama.rn native libraries are not installed.\n" +
        "  Run `node node_modules/llama.rn/install/download-native-artifacts.js` first\n" +
        "  (it needs direct GitHub access; set a proxy or use RNLLAMA_SKIP_POSTINSTALL=1\n" +
        "  and install the tarball manually if the download fails).",
    );
    return;
  }

  let removed = 0;
  let freedBytes = 0;

  for (const abi of fs.readdirSync(jniLibsRoot)) {
    const abiDir = path.join(jniLibsRoot, abi);
    if (!fs.statSync(abiDir).isDirectory()) continue;

    for (const entry of fs.readdirSync(abiDir)) {
      if (!entry.startsWith("librnllama") || !entry.endsWith(".so")) continue;
      if (KEEP_VARIANTS.has(entry)) continue;

      const fullPath = path.join(abiDir, entry);
      freedBytes += fs.statSync(fullPath).size;
      removePath(fullPath);
      removed += 1;
    }
  }

  console.log(
    `prune-llama-variants: removed ${removed} variant(s), freed ${(
      freedBytes / 1048576
    ).toFixed(1)} MB`,
  );
}

function removeHexagonPayload() {
  // The preBuild task `syncRNLlamaHtpAssets` copies HTP libraries from
  // node_modules/llama.rn/bin into the app's assets directory. Deleting the
  // source makes the task a no-op, and clearing the app assets removes any
  // copy left by an earlier build.
  const htpRemoved = removePath(htpSourceRoot);
  const assetsRemoved = removePath(path.join(appAssetsRoot, "ggml-hexagon"));

  if (htpRemoved || assetsRemoved) {
    console.log("prune-llama-variants: removed Hexagon/OpenCL payload");
  }
}

pruneNativeLibraries();
removeHexagonPayload();
