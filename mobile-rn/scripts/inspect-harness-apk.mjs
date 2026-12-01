import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { inspectAndroidElf } from './harness-artifact.mjs';
const filename=process.argv[2];if(!filename)throw new Error('Pass the built APK path');
const fd=fs.openSync(filename,'r');const size=fs.fstatSync(fd).size;
function read(offset,length){if(offset<0||length<0||offset+length>size)throw new Error('Invalid ZIP offset');const bytes=Buffer.alloc(length);let at=0;while(at<length){const n=fs.readSync(fd,bytes,at,length-at,offset+at);if(!n)throw new Error('Truncated APK');at+=n}return bytes;}
try{
 const tailStart=Math.max(0,size-65557),tail=read(tailStart,size-tailStart);let end=-1;
 for(let i=tail.length-22;i>=0;i--){if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){end=i;break}}
 if(end<0)throw new Error('APK lacks ZIP end record');
 const directory=read(tail.readUInt32LE(end+16),tail.readUInt32LE(end+12)),entries=new Map();
 for(let pos=0;pos+46<=directory.length;){if(directory.readUInt32LE(pos)!==0x02014b50)throw new Error('Invalid ZIP directory');const n=directory.readUInt16LE(pos+28),x=directory.readUInt16LE(pos+30),c=directory.readUInt16LE(pos+32);const name=directory.subarray(pos+46,pos+46+n).toString('utf8');entries.set(name,{method:directory.readUInt16LE(pos+10),compressed:directory.readUInt32LE(pos+20),length:directory.readUInt32LE(pos+24),offset:directory.readUInt32LE(pos+42)});pos+=46+n+x+c;}
 function extract(name){const e=entries.get(name);if(!e)throw new Error('Missing APK entry '+name);const h=read(e.offset,30);if(h.readUInt32LE(0)!==0x04034b50)throw new Error('Invalid local ZIP header');const bytes=read(e.offset+30+h.readUInt16LE(26)+h.readUInt16LE(28),e.compressed);const result=e.method===0?bytes:e.method===8?zlib.inflateRawSync(bytes,{maxOutputLength:512*1024*1024}):null;if(!result||result.length!==e.length)throw new Error('Unexpected compression');return result;}
 const agy=extract('lib/arm64-v8a/libopenficm_agy.so'),launcher=extract('lib/arm64-v8a/libopenficm_launcher.so');
 const metadata=JSON.parse(extract('assets/harness/agy.json').toString('utf8'));
 const agyHash=crypto.createHash('sha512').update(agy).digest('hex');if(agyHash!==metadata.binarySha512)throw new Error('APK runtime differs from verified staged executable');
 const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT;
 let manifestVerified=false;
 let experimentalEdition;
 const requireExperimental=process.argv.includes('--require-experimental');
 if(requireExperimental&&!sdk)throw new Error('ANDROID_HOME is required to verify experimental identity');
 if(sdk){const tool=path.join(sdk,'build-tools/36.0.0',process.platform==='win32'?'aapt.exe':'aapt');const dump=spawnSync(tool,['dump','xmltree',filename,'AndroidManifest.xml'],{encoding:'utf8',shell:false});if(dump.status!==0)throw new Error('aapt manifest inspection failed');manifestVerified=/extractNativeLibs[^\n]*0xffffffff/i.test(dump.stdout);if(!manifestVerified)throw new Error('APK does not enable native library extraction');
  if(requireExperimental){
   const badging=spawnSync(tool,['dump','badging',filename],{encoding:'utf8',shell:false,windowsHide:true});
   if(badging.status!==0)throw new Error('aapt badging inspection failed');
   const packageName=/package: name='([^']+)'/.exec(badging.stdout)?.[1];
   const versionName=/versionName='([^']+)'/.exec(badging.stdout)?.[1];
   const label=/application-label:'([^']+)'/.exec(badging.stdout)?.[1];
   if(!['com.openfic.mobile.beta.cli','com.openfic.mobile.beta.cli.harnesspreview'].includes(packageName))throw new Error('Experimental APK could replace the normal app');
   if(versionName!=='0.18.0-cli-beta.1'||label!=='OpenFicM CLI 实验版')throw new Error('Experimental version or app label is missing');
   if(!dump.stdout.includes('com.openfic.mobile.beta.MainApplication')||!dump.stdout.includes('com.openfic.mobile.beta.MainActivity'))throw new Error('Experimental ID changed the Android entry-point classes');
   experimentalEdition={packageName,versionName,label,entryPointsVerified:true};
  }
 }
 const codexPackaged=entries.has('lib/arm64-v8a/libopenficm_codex.so');
 if(process.argv.includes('--require-both')&&!codexPackaged)throw new Error('The requested dual-kernel APK has no actual Codex executable');
 let codex;
 if(codexPackaged){
  const binary=extract('lib/arm64-v8a/libopenficm_codex.so');
  const meta=JSON.parse(extract('assets/harness/codex.json').toString('utf8'));
  const catalog=extract('assets/harness/codex-model-catalog.json');
  if(crypto.createHash('sha512').update(binary).digest('hex')!==meta.binarySha512)throw new Error('APK Codex differs from verified Android build');
  if(crypto.createHash('sha512').update(catalog).digest('hex')!==meta.mobileCatalogSha512)throw new Error('APK Codex catalog differs from verified configuration');
  const models=JSON.parse(catalog.toString('utf8')).models;
  if(!Array.isArray(models)||!models.length||models.some(model=>model.tool_mode!=='direct'||model.apply_patch_tool_type!==null||model.supports_search_tool!==false||model.multi_agent_version!==null))throw new Error('Codex mobile catalog enables unsupported execution modes');
  for(const file of ['Codex-LICENSE.txt','Codex-NOTICE.txt']){
   const expected=fs.readFileSync(new URL('../android/harness/licenses/'+file,import.meta.url));
   if(!extract('assets/licenses/'+file).equals(expected))throw new Error('APK lacks matching Codex license notices');
  }
  codex={licenseNoticesVerified:true,version:meta.version,bytes:binary.length,sha512Verified:true,catalogSha512Verified:true,...inspectAndroidElf(binary)};
 }
 const report={apk:path.resolve(filename),bytes:size,agy:{version:metadata.version,bytes:agy.length,sha512Verified:true,...inspectAndroidElf(agy)},launcher:inspectAndroidElf(launcher),codexPackaged,codex,experimentalEdition,nativeExtractionVerified:manifestVerified,deviceExecuted:false};
 console.log(JSON.stringify(report,null,2));
}finally{fs.closeSync(fd)}
