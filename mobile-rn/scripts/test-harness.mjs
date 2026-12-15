import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Offline protocol/workspace regressions. Real CLI, JVM and device checks are separate.
const scripts = [
  'test-cli-experimental-release.mjs',
  'test-codex-catalog.mjs',
  'test-harness-config.mjs',
  'test-harness-runtime.mjs',
  'test-harness-workspace.mjs',
  'test-agy-protocol.mjs',
  'test-llm-streams.mjs',
  'test-oh-story-updater.mjs',
  'test-agent-efficiency.mjs',
  'test-cloud-retrieval.mjs',
  'test-custom-headers.mjs',
];
for (const script of scripts) {
  console.log(`\n=== ${script} ===`);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url))], {
    stdio: 'inherit', shell: false, windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
