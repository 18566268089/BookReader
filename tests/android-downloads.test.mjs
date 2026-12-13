import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {jdkPackage,commandLinePackage,childPath,downloadVerified} from '../scripts/android-downloads.mjs';

test('JDK metadata must identify a Windows x64 JDK 21 ZIP with SHA256',()=>{
  const assets=[{version:{major:21},binary:{os:'windows',architecture:'x64',image_type:'jdk',package:{link:'https://github.com/adoptium/temurin21-binaries/releases/download/test/jdk.zip',checksum:'a'.repeat(64)}}}];
  assert.equal(jdkPackage(assets).algorithm,'sha256');
  assert.throws(()=>jdkPackage({}),/格式/);assert.throws(()=>jdkPackage([{...assets[0],version:{major:25}}]),/元数据/);
  assets[0].binary.package.link='http://example.com/jdk.zip';assert.throws(()=>jdkPackage(assets),/元数据/);
});

test('SDK metadata selects stable Windows archive and includes license for interactive review',()=>{
  const archive=(os,name)=>`<archive><host-os>${os}</host-os><complete><checksum type="sha1">\n  ${'b'.repeat(40)}\n</checksum><url>${name}</url></complete></archive>`;
  const xml=`<repository><license id="android-sdk-license" type="text">Test license &amp; conditions</license><remotePackage path="cmdline-tools;20.0"><archives>${archive('windows','commandlinetools-win-older.zip')}</archives></remotePackage><remotePackage path="cmdline-tools;latest"><archives>${archive('linux','commandlinetools-linux_latest.zip')}${archive('windows','commandlinetools-win_latest.zip')}</archives></remotePackage></repository>`;
  const pkg=commandLinePackage(xml);assert.equal(pkg.url,'https://dl.google.com/android/repository/commandlinetools-win_latest.zip');assert.equal(pkg.license,'Test license & conditions');
  assert.throws(()=>commandLinePackage(xml.replace(/<license[\s\S]*?<\/license>/,'')),/许可/);
});

test('tool destinations cannot escape the project tools directory',()=>{
  const base=path.join(os.tmpdir(),'bookreader-tools');
  assert.equal(childPath(base,'downloads','jdk.zip'),path.join(base,'downloads','jdk.zip'));
  assert.throws(()=>childPath(base,'..','other','jdk.zip'),/超出/);
});

test('downloads are checksum verified, reused on retry and rejected on mismatch',async()=>{
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'bookreader-downloads-')),file=path.join(base,'jdk.zip');const data=Buffer.from('test vendor archive');
  const pkg={url:'https://example.com/jdk.zip',algorithm:'sha256',checksum:createHash('sha256').update(data).digest('hex')};let downloads=0;
  const fetchImpl=async()=>{downloads++;return new Response(data);};
  await downloadVerified(pkg,file,{fetchImpl});await downloadVerified(pkg,file,{fetchImpl});assert.equal(downloads,1);assert.deepEqual(await fs.readFile(file),data);
  await assert.rejects(()=>downloadVerified({...pkg,checksum:'0'.repeat(64)},path.join(base,'bad.zip'),{fetchImpl}),/校验失败/);
});
