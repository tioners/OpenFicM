import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { inspectAndroidElf } from './harness-artifact.mjs';
import { buildCodexMobileCatalog } from './codex-catalog.mjs';

const args = process.argv.slice(2);
function option(name) { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1]; }
if (!args.includes('--personal-test')) throw new Error('Only private development staging is implemented. Pass --personal-test; do not distribute AGY binaries without separately confirming redistribution terms.');
const kernel = option('--kernel');
if (kernel !== 'agy' && kernel !== 'codex') throw new Error('Use --kernel agy or --kernel codex');
let mobileCatalog, upstreamCatalogSha512;
let binary, version = option('--version') || 'local-build', sha512;
if (kernel === 'agy') {
  const archivePath = option('--archive'), manifestPath = option('--manifest');
  if (!archivePath || !manifestPath) throw new Error('AGY requires an official archive and manifest');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const url = new URL(manifest.url);
  if (url.origin !== 'https://storage.googleapis.com' || !url.pathname.startsWith('/antigravity-public/antigravity-cli/') || !url.pathname.endsWith('/android-arm/cli_android_arm64.tar.gz') || !/^[a-f\d]{128}$/i.test(manifest.sha512)) throw new Error('Unexpected official Android manifest');
  const archive = fs.readFileSync(archivePath);
  sha512 = crypto.createHash('sha512').update(archive).digest('hex');
  if (sha512 !== manifest.sha512.toLowerCase()) throw new Error('Official archive SHA-512 mismatch');
  version = manifest.version;
  const tar = zlib.gunzipSync(archive, { maxOutputLength: 512 * 1024 * 1024 });
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(x => x === 0)) break;
    const name = header.subarray(0, 100).toString('utf8').split('\0')[0];
    const size = parseInt(header.subarray(124, 136).toString('utf8').replace(/\0/g, '').trim() || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0 || offset + 512 + size > tar.length) throw new Error('Invalid tar entry');
    if (name === 'antigravity') { if (binary) throw new Error('Duplicate AGY archive entry'); binary = tar.subarray(offset + 512, offset + 512 + size); }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  if (!binary) throw new Error('AGY archive lacks expected executable');
} else {
  const file = option('--binary'), expected = option('--sha512');
  if (!file || !expected || !/^[a-f\d]{128}$/i.test(expected)) throw new Error('Codex requires a separately built Android binary and pinned --sha512');
  const catalogPath = option('--model-catalog');
  if (!catalogPath) throw new Error('Codex requires --model-catalog from the pinned official models-manager/models.json');
  const catalogBytes = fs.readFileSync(catalogPath);
  if (catalogBytes.length > 4_000_000) throw new Error('Codex model catalog is oversized');
  upstreamCatalogSha512 = crypto.createHash('sha512').update(catalogBytes).digest('hex');
  mobileCatalog = Buffer.from(JSON.stringify(buildCodexMobileCatalog(JSON.parse(catalogBytes.toString('utf8')))));
  binary = fs.readFileSync(file); sha512 = crypto.createHash('sha512').update(binary).digest('hex');
  if (sha512 !== expected.toLowerCase()) throw new Error('Codex binary SHA-512 mismatch');
}
const elf = inspectAndroidElf(binary);
const app = path.resolve(fileURLToPath(new URL('../android/app/', import.meta.url)));
const destination = path.join(app, 'src/main/jniLibs/arm64-v8a', `libopenficm_${kernel}.so`);
if (!destination.startsWith(app + path.sep)) throw new Error('Staging path outside app workspace');
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, binary);
const metadataDir = path.join(app, 'src/main/assets/harness'); fs.mkdirSync(metadataDir, { recursive: true });
if (mobileCatalog) fs.writeFileSync(path.join(metadataDir, 'codex-model-catalog.json'), mobileCatalog);
const metadata = { kernel, version, upstreamCatalogSha512, mobileCatalogSha512: mobileCatalog ? crypto.createHash('sha512').update(mobileCatalog).digest('hex') : undefined, binaryBytes: binary.length, binarySha512: crypto.createHash('sha512').update(binary).digest('hex'), archiveSha512: kernel === 'agy' ? sha512 : undefined, ...elf, personalTestOnly: true };
fs.writeFileSync(path.join(metadataDir, `${kernel}.json`), JSON.stringify(metadata, null, 2));
console.log(JSON.stringify({ ...metadata, stagedPath: destination, executed: false }));
