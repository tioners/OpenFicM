import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = relative => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
const pkg = JSON.parse(read('../package.json'));
const lock = JSON.parse(read('../package-lock.json'));
const expo = JSON.parse(read('../app.json')).expo;
const gradle = read('../android/app/build.gradle');

test('release version is synchronized across all build inputs', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(expo.version, pkg.version);
  assert.ok(gradle.includes('versionName "' + pkg.version + '"'));
  assert.ok(gradle.includes('versionCode ' + expo.android.versionCode));
});

test('formal release uses com.openfic.mobile applicationId and preserves Java namespace', () => {
  assert.equal(expo.android.package, 'com.openfic.mobile');
  assert.ok(gradle.includes("applicationId '" + expo.android.package + "'"));
  assert.ok(gradle.includes('applicationIdSuffix ".harnesspreview"'));
  assert.ok(gradle.includes("namespace 'com.openfic.mobile.beta'"));
  const manifest = read('../android/app/src/main/AndroidManifest.xml');
  assert.ok(manifest.includes('android:name="com.openfic.mobile.beta.MainApplication"'));
  assert.ok(manifest.includes('android:name="com.openfic.mobile.beta.MainActivity"'));
});

test('launcher labels and UI no longer display CLI experimental warnings', () => {
  assert.equal(expo.name, 'OpenFicM');
  assert.ok(read('../android/app/src/main/res/values/strings.xml').includes('<string name="app_name">OpenFicM</string>'));
  assert.equal(read('../src/screens/assistant-screen.tsx').includes('CliExperimentalNotice'), false);
  assert.equal(read('../src/components/harness-settings.tsx').includes('CliExperimentalNotice'), false);
  assert.ok(read('../src/components/harness-settings.tsx').includes('创作助手内核'));
});

test('release notes exist for the formal version', () => {
  const notes = read(`../../docs/releases/v${pkg.version}.md`);
  assert.ok(notes.includes(pkg.version));
  assert.doesNotMatch(notes, /anyrouter/i);
});

test('Codex license, notice and sanitized mobile model catalog are preserved in the APK assets', () => {
  for (const file of ['Codex-LICENSE.txt', 'Codex-NOTICE.txt']) {
    const license = read('../android/harness/licenses/' + file);
    assert.ok(license.length > 100);
    assert.equal(read('../android/app/src/main/assets/licenses/' + file), license);
  }
  const catalog = JSON.parse(read('../android/app/src/main/assets/harness/codex-model-catalog.json'));
  assert.ok(Array.isArray(catalog.models) && catalog.models.length >= 10);
  for (const model of catalog.models) {
    assert.equal(model.tool_mode, 'direct');
    assert.equal(model.supports_search_tool, false);
    assert.equal(model.apply_patch_tool_type, null);
    assert.equal(model.multi_agent_version, null);
    assert.equal(model.multi_agent_tools_in_code_mode, false);
  }
});

test('CI runs the regression suite', () => {
  const workflow = read('../../.github/workflows/mobile-ci.yml');
  assert.ok(workflow.includes('npm run test:harness'));
  assert.ok(read('./test-harness.mjs').includes('test-oh-story-updater.mjs'));
});
