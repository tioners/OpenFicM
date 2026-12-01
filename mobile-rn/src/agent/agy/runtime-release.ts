/** 只接受 Google 官方安装器使用的 Android Bionic 发布源；不接受任意用户提供的可执行文件地址。 */
export const AGY_ANDROID_MANIFEST_URL = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/android_arm64.json";

export interface AgyAndroidRelease {
  version: string;
  url: string;
  sha512: string;
  target: "android_arm64";
}

export function parseAgyAndroidRelease(value: unknown): AgyAndroidRelease {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("AGY 发布清单格式无效");
  const manifest = value as Record<string, unknown>;
  if (typeof manifest.version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/.test(manifest.version)) throw new Error("AGY 发布版本号无效");
  if (typeof manifest.sha512 !== "string" || !/^[a-fA-F0-9]{128}$/.test(manifest.sha512)) throw new Error("AGY 发布清单缺少有效的 SHA-512");
  if (typeof manifest.url !== "string") throw new Error("AGY 发布清单缺少下载地址");
  let url: URL;
  try { url = new URL(manifest.url); } catch { throw new Error("AGY 下载地址无效"); }
  if (url.protocol !== "https:" || url.hostname !== "storage.googleapis.com" || url.port || url.username || url.password || url.hash || url.search
    || !url.pathname.startsWith("/antigravity-public/antigravity-cli/") || !url.pathname.endsWith("/android-arm/cli_android_arm64.tar.gz")) {
    throw new Error("AGY 下载地址不是 Google 官方 Android 发布源");
  }
  return { version: manifest.version, url: url.href, sha512: manifest.sha512.toLowerCase(), target: "android_arm64" };
}
