#!/usr/bin/env node
/**
 * Downloads llama.rn's prebuilt Android native libraries.
 *
 * llama.rn's own postinstall script (install/download-native-artifacts.js) uses
 * a bare https.get and therefore ignores HTTP(S)_PROXY. On networks where
 * github.com is only reachable through a proxy, that script fails and the
 * package is left without any native libraries, so the app builds but local
 * retrieval cannot load a model.
 *
 * This script resolves the same artifact URL and SHA-256 from llama.rn's own
 * manifest, honours HTTPS_PROXY / HTTP_PROXY, verifies the checksum, and
 * extracts it to the expected path.
 *
 * Usage:
 *   node scripts/fetch-llama-native.js
 *   HTTPS_PROXY=http://127.0.0.1:10808 node scripts/fetch-llama-native.js
 */

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const projectRoot = path.resolve(__dirname, "..");
const llamaRoot = path.join(projectRoot, "node_modules", "llama.rn");
const manifestPath = path.join(llamaRoot, "install", "native-artifacts.json");
const packageJsonPath = path.join(llamaRoot, "package.json");

function proxyUrl() {
  return (
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    null
  );
}

function buildUrl() {
  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  const repo = (
    typeof pkg.repository === "string" ? pkg.repository : pkg.repository.url
  )
    .replace(/^git\+/, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const artifact = (manifest.artifacts || []).find(
    (item) => item.relativePath && item.relativePath.includes("jniLibs"),
  );
  if (!artifact) throw new Error("No Android jniLibs artifact in manifest");
  return {
    url: `${repo}/releases/download/v${pkg.version}/${artifact.assetName}`,
    sha256: artifact.sha256,
    targetRelativePath: artifact.relativePath,
  };
}

/** Returns true when the installed libraries already match the manifest. */
function alreadyInstalled(targetRelativePath, sha256) {
  const markerPath = path.join(
    llamaRoot,
    targetRelativePath,
    "..",
    ".llama-rn.sha256",
  );
  if (!fs.existsSync(markerPath)) return false;
  return fs.readFileSync(markerPath, "utf8").trim() === sha256;
}

/**
 * Downloads with curl when available because curl handles proxy and redirects
 * correctly on every platform; falls back to Node's https for the direct case.
 */
function download(url, destination) {
  const proxy = proxyUrl();
  const curlProbe = spawnSync("curl", ["--version"], { stdio: "ignore" });

  if (!curlProbe.error && curlProbe.status === 0) {
    const args = [
      "--location",
      "--fail",
      "--silent",
      "--show-error",
      "--retry",
      "3",
      "--max-time",
      "300",
      "-o",
      destination,
    ];
    if (proxy) args.push("--proxy", proxy);
    args.push(url);

    const result = spawnSync("curl", args, { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`curl exited with status ${result.status}`);
    }
    return;
  }

  const https = require("https");
  const http = require("http");
  const { pipeline } = require("stream/promises");

  return new Promise((resolve, reject) => {
    const transport = new URL(url).protocol === "http:" ? http : https;
    const options = {
      headers: { "User-Agent": "openficm-fetch-llama-native" },
    };
    if (proxy) {
      const parsed = new URL(proxy);
      options.host = parsed.hostname;
      options.port = parsed.port || 80;
      options.path = url;
      options.headers.Host = new URL(url).host;
      transport.get(options, (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`HTTP ${response.statusCode} for ${url}`));
          return;
        }
        pipeline(response, fs.createWriteStream(destination)).then(resolve, reject);
      }).on("error", reject);
      return;
    }
    transport
      .get(url, options, (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`HTTP ${response.statusCode} for ${url}`));
          return;
        }
        pipeline(response, fs.createWriteStream(destination)).then(resolve, reject);
      })
      .on("error", reject);
  });
}

async function main() {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`llama.rn is not installed at ${llamaRoot}. Run npm ci first.`);
  }

  const { url, sha256, targetRelativePath } = buildUrl();

  if (alreadyInstalled(targetRelativePath, sha256)) {
    console.log("fetch-llama-native: already installed and verified");
    return;
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "openficm-llama-"));
  const archivePath = path.join(tempDir, "llama-rn-android-jni-libs.tar.gz");

  try {
    const proxy = proxyUrl();
    console.log(
      `fetch-llama-native: downloading ${url}${proxy ? ` via ${proxy}` : " (direct)"}`,
    );
    await download(url, archivePath);

    const actual = crypto
      .createHash("sha256")
      .update(fs.readFileSync(archivePath))
      .digest("hex");
    if (actual !== sha256) {
      throw new Error(`SHA-256 mismatch: expected ${sha256}, received ${actual}`);
    }

    fs.rmSync(path.join(llamaRoot, targetRelativePath), {
      recursive: true,
      force: true,
    });

    const extracted = spawnSync(
      "tar",
      ["-xzf", archivePath, "-C", llamaRoot, targetRelativePath],
      { stdio: "inherit" },
    );
    if (extracted.error) throw extracted.error;
    if (extracted.status !== 0) {
      throw new Error(`tar exited with status ${extracted.status}`);
    }

    fs.writeFileSync(
      path.join(llamaRoot, targetRelativePath, ".llama-rn.sha256"),
      `${sha256}\n`,
    );
    console.log(`fetch-llama-native: installed ${targetRelativePath}`);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`fetch-llama-native: ${error.message}`);
  process.exitCode = 1;
});
