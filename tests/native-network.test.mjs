import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

test('Android LAN bridge uses the desktop frame format and rejects invalid lengths',t=>{
  const root=fileURLToPath(new URL('../',import.meta.url));
  const jdk=path.join(root,'.tools','jdk-21','bin'),ext=process.platform==='win32'?'.exe':'';
  if(!existsSync(path.join(jdk,'javac'+ext))){t.skip('Project JDK not installed');return;}
  const output=mkdtempSync(path.join(tmpdir(),'bookreader-frames-'));
  try{
    const compile=spawnSync(path.join(jdk,'javac'+ext),['-encoding','UTF-8','-d',output,
      path.join(root,'android/app/src/main/java/com/bookreader/shiye/LanTransport.java'),
      path.join(root,'tests/fixtures/LanFrameTest.java')],{encoding:'utf8'});
    assert.equal(compile.status,0,compile.stderr);
    const input=Buffer.concat(['SHIYE1 hello','同步','a'.repeat(48000)].map(value=>{
      const data=Buffer.from(value),size=Buffer.alloc(4);size.writeUInt32BE(data.length);
      return Buffer.concat([size,data]);
    }));
    const run=spawnSync(path.join(jdk,'java'+ext),['-cp',output,'com.bookreader.shiye.LanFrameTest'],{input});
    assert.equal(run.status,0,run.stderr?.toString());assert.deepEqual(run.stdout,input);
  }finally{assert.equal(path.dirname(path.resolve(output)),path.resolve(tmpdir()));rmSync(output,{recursive:true,force:true});}
});

test('native Android retry policy retries transport errors and preserves certificate and address failures',t=>{
  const root=fileURLToPath(new URL('../',import.meta.url));
  const jdk=path.join(root,'.tools','jdk-21','bin');
  const ext=process.platform==='win32'?'.exe':'';
  if(!existsSync(path.join(jdk,'javac'+ext))){t.skip('Project JDK not installed');return;}
  const output=mkdtempSync(path.join(tmpdir(),'bookreader-network-test-'));
  try{
    const compile=spawnSync(path.join(jdk,'javac'+ext),['-encoding','UTF-8','-d',output,
      path.join(root,'android/app/src/main/java/com/bookreader/shiye/NetworkRetryPolicy.java'),
      path.join(root,'android/app/src/main/java/com/bookreader/shiye/SearchForm.java'),
      path.join(root,'android/app/src/main/java/com/bookreader/shiye/SourceAddressPolicy.java'),
      path.join(root,'tests/fixtures/NativeNetworkPolicyTest.java')],{encoding:'utf8'});
    assert.equal(compile.status,0,compile.stderr);
    const run=spawnSync(path.join(jdk,'java'+ext),['-cp',output,'NativeNetworkPolicyTest'],{encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);assert.match(run.stdout,/verified/);
  }finally{assert.equal(path.dirname(path.resolve(output)),path.resolve(tmpdir()));rmSync(output,{recursive:true,force:true});}
});
