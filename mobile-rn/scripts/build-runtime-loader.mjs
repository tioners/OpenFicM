// Build only OpenFicM's tiny launcher/loader compatibility assets, not either CLI.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
const mobile = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) throw new Error("Set ANDROID_HOME");
const ndk = "27.1.12297006";
const host = process.platform === "win32" ? "windows-x86_64" : process.platform === "darwin" ? "darwin-x86_64" : "linux-x86_64";
const compiler = path.join(sdk, "ndk", ndk, "toolchains/llvm/prebuilt", host, "bin", process.platform === "win32" ? "clang.exe" : "clang");
const destination = path.join(mobile, "android/app/src/main/jniLibs/arm64-v8a");
fs.mkdirSync(destination, { recursive: true });
for (const [source, name, flags] of [
  ["launcher.c", "libopenficm_launcher.so", ["-fPIE", "-pie"]],
  ["runtime-compat.c", "libopenficm_runtime_compat.so", ["-fPIC", "-shared", "-ldl"]],
]) {
  const result = spawnSync(compiler, ["--target=aarch64-linux-android28", "-O2", "-Wall", "-Wextra", ...flags, "-Wl,-z,max-page-size=16384", path.join(mobile, "android/harness", source), "-o", path.join(destination, name)], { stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Native runtime helper build failed (${result.status})`);
}
console.log("Built tiny ARM64 launcher and runtime compatibility library.");
