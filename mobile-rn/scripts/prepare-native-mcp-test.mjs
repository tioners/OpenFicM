import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import crypto from 'node:crypto';
const dir=path.join(os.tmpdir(),'openficm-native-tests');fs.mkdirSync(dir,{recursive:true});const url='https://repo.maven.apache.org/maven2/org/json/json/20240303/json-20240303.jar';
const file=path.join(dir,'json.jar');
const checksumResponse=await fetch(url+'.sha1',{signal:AbortSignal.timeout(45000)});if(!checksumResponse.ok)throw new Error('Maven checksum HTTP '+checksumResponse.status);const expected=(await checksumResponse.text()).trim();
let bytes=fs.existsSync(file)?fs.readFileSync(file):null;
if(!bytes||crypto.createHash('sha1').update(bytes).digest('hex')!==expected){const r=await fetch(url,{signal:AbortSignal.timeout(45000)});if(!r.ok)throw new Error('Maven dependency HTTP '+r.status);bytes=Buffer.from(await r.arrayBuffer());if(crypto.createHash('sha1').update(bytes).digest('hex')!==expected)throw new Error('Maven checksum mismatch');fs.writeFileSync(file,bytes)}
console.log('Native MCP JVM test dependency verified');
