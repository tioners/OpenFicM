// Generate unsigned, code-free runtime component manifests using the local Android SDK.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const sdk = option("--sdk-root", process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT);
const output = option("--output");
if (!sdk || !output) throw new Error("Provide --sdk-root and --output");
const tools = option("--build-tools", "36.0.0");
const api = option("--api", "36");
const aapt2 = join(sdk, "build-tools", tools, process.platform === "win32" ? "aapt2.exe" : "aapt2");
const androidJar = join(sdk, "platforms", `android-${api}`, "android.jar");
const templates = resolve(output, "harness/templates");
// Source XML is outside assets and will not be bundled.
const source = resolve(output, "../harnessRuntimeTemplateManifests");
mkdirSync(templates, { recursive: true }); mkdirSync(source, { recursive: true });
for (const host of ["com.openfic.mobile.beta.cli", "com.openfic.mobile.beta.cli.harnesspreview"]) {
  for (const kernel of ["codex", "agy"]) {
    const id = `${host}.runtime.${kernel}`;
    const manifest = join(source, `${id}.xml`);
    writeFileSync(manifest, `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${id}" android:versionCode="1" android:versionName="runtime-component-1">
  <uses-sdk android:minSdkVersion="28" android:targetSdkVersion="${api}"/>
  <application android:label="OpenFicM ${kernel === "codex" ? "Codex" : "AGY"} 内核" android:hasCode="false" android:extractNativeLibs="true" android:allowBackup="false"/>
</manifest>
`);
    const result = spawnSync(aapt2, ["link", "-I", androidJar, "--manifest", manifest, "-o", join(templates, `${host}.${kernel}.apk`)], { stdio: "inherit", windowsHide: true });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Runtime template generation failed (${result.status})`);
  }
}
console.log("Generated four unsigned CLI-free runtime templates.");
