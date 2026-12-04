import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
const read = relative => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
const pkg = JSON.parse(read('../package.json'));
const lock = JSON.parse(read('../package-lock.json'));
const expo = JSON.parse(read('../app.json')).expo;
const gradle = read('../android/app/build.gradle');
const source = ts.transpileModule(read('../src/settings/cli-experimental.ts'), {compilerOptions: {module: ts.ModuleKind.ESNext}}).outputText;
const notice = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
test('experimental version is explicit and synchronized in all build inputs', () => {
  assert.match(pkg.version, /^0\.18\.0-cli-beta\.\d+$/);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(expo.version, pkg.version);
  assert.ok(gradle.includes('versionName "' + pkg.version + '"'));
});
test('all CLI builds use an independent ID and keep the original Java namespace', () => {
  assert.equal(expo.android.package, 'com.openfic.mobile.beta.cli');
  assert.ok(gradle.includes("applicationId '" + expo.android.package + "'"));
  assert.ok(gradle.includes('applicationIdSuffix ".harnesspreview"'));
  assert.ok(gradle.includes("namespace 'com.openfic.mobile.beta'"));
  const manifest = read('../android/app/src/main/AndroidManifest.xml');
  assert.ok(manifest.includes('android:name="com.openfic.mobile.beta.MainApplication"'));
  assert.ok(manifest.includes('android:name="com.openfic.mobile.beta.MainActivity"'));
});
test('launcher labels identify the experiment', () => {
  assert.equal(expo.name, 'OpenFicM CLI 实验版');
  for (const variant of ['main', 'harnessPreview']) {
    assert.ok(read('../android/app/src/' + variant + '/res/values/strings.xml').includes('OpenFicM CLI 实验版'));
  }
});
test('warning discourages ordinary use and explains data isolation', () => {
  assert.equal(notice.CLI_EXPERIMENT_TITLE, 'CLI 缝合实验版');
  assert.ok(notice.CLI_EXPERIMENT_WARNING.includes('Codex / AGY CLI'));
  assert.ok(notice.CLI_EXPERIMENT_WARNING.includes('非特殊情况不建议使用'));
  assert.ok(notice.CLI_EXPERIMENT_WARNING.includes('日常创作优先使用普通版'));
  assert.ok(notice.CLI_EXPERIMENT_INSTALL_NOTE.includes('不覆盖普通版'));
  assert.ok(notice.CLI_EXPERIMENT_INSTALL_NOTE.includes('互不共享'));
});
test('warning is displayed in the assistant and model/provider settings', () => {
  assert.ok(read('../src/screens/assistant-screen.tsx').includes('<CliExperimentalNotice />'));
  assert.ok(read('../src/components/harness-settings.tsx').includes('<CliExperimentalNotice />'));
  assert.ok(read('../src/components/cli-experimental-notice.tsx').includes('{CLI_EXPERIMENT_WARNING}'));
});
test('release notes and READMEs distinguish the experiment from the normal edition', () => {
  // 草稿只对应 beta.1；每个实验版本自己的公告在 docs/releases/<版本>.md。
  const notes = read(`../../docs/releases/${pkg.version}.md`);
  assert.ok(notes.includes(pkg.version));
  assert.ok(notes.includes('非特殊情况不建议使用'));
  assert.ok(notes.includes('不替代普通版'));
  assert.doesNotMatch(notes, /anyrouter/i);
  assert.ok(read('../../README.md').includes('CLI 缝合实验版'));
  assert.ok(read('../../README_EN.md').includes('separate CLI-spliced experiment'));
});
test('Codex license and notice are preserved in the APK assets', () => {
  for (const file of ['Codex-LICENSE.txt', 'Codex-NOTICE.txt']) {
    const license = read('../android/harness/licenses/' + file);
    assert.ok(license.length > 100);
    assert.equal(read('../android/app/src/main/assets/licenses/' + file), license);
  }
});
test('CI runs the independent branch regression suite', () => {
  const workflow = read('../../.github/workflows/mobile-ci.yml');
  assert.ok(workflow.includes('branches: [main, cli-harness-beta]'));
  assert.ok(workflow.includes('npm run test:harness'));
  assert.ok(read('./test-harness.mjs').includes('test-cli-experimental-release.mjs'));
});
