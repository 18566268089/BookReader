import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {detectAndroidEnvironment,writeAndroidSdkLocation} from '../scripts/android-environment.mjs';
async function fixture(){return fs.mkdtemp(path.join(os.tmpdir(),'bookreader-android-env-'));}
async function file(root,name,text=''){const full=path.join(root,name);await fs.mkdir(path.dirname(full),{recursive:true});await fs.writeFile(full,text);return full;}
async function jdk(home,version){await file(home,'bin/java.exe');await file(home,'bin/javac.exe');await file(home,'release',`JAVA_VERSION="${version}"`);}
async function sdk(home){await file(home,'platforms/android-35/android.jar');await file(home,'build-tools/35.0.0/aapt2.exe');}
const options=root=>({projectRoot:root,env:{},windows:true,searchSystem:false});

test('Android detector finds portable JDK and SDK without environment variables',async()=>{
  const root=await fixture(),javaHome=path.join(root,'.tools','jdk-21'),androidSdk=path.join(root,'.tools','android-sdk');await jdk(javaHome,'21.0.7');await sdk(androidSdk);
  const result=await detectAndroidEnvironment(options(root));assert.deepEqual(result.missing,[]);assert.equal(result.javaHome,javaHome);assert.equal(result.androidSdk,androidSdk);
});

test('Android detector honors non-default local paths and accepts UTF-8 BOM config',async()=>{
  const root=await fixture();await jdk(path.join(root,'Custom JDK'),'17.0.15');await sdk(path.join(root,'Custom SDK'));
  await file(root,'android-build.local.json','\uFEFF'+JSON.stringify({javaHome:'Custom JDK',androidSdk:'Custom SDK'}));
  const result=await detectAndroidEnvironment(options(root));assert.deepEqual(result.missing,[]);assert.equal(result.javaVersion,'17.0.15');assert.equal(result.androidSdk,path.join(root,'Custom SDK'));
});

test('Android detector reports JDK and SDK missing together and rejects incompatible Java',async()=>{
  const root=await fixture();await jdk(path.join(root,'.tools','jdk-25'),'25.0.1');
  const result=await detectAndroidEnvironment(options(root));assert.equal(result.javaHome,null);assert.equal(result.incompatibleJdks[0].version,'25.0.1');assert.equal(result.missing.length,3);
  assert.ok(result.missing.some(m=>m.includes('Platform 35')));assert.ok(result.missing.some(m=>m.includes('Build-Tools 35.0.0')));
});

test('SDK location preserves local properties and overrides a stale SDK path',async()=>{
  const root=await fixture(),javaHome=path.join(root,'.tools','jdk-21'),androidSdk=path.join(root,'SDK');await jdk(javaHome,'21.0.7');await sdk(androidSdk);
  await file(root,'android/local.properties','# keep comment\nsdk.dir=missing\nother.setting=keep\n');
  await writeAndroidSdkLocation(root,androidSdk);
  const text=await fs.readFile(path.join(root,'android','local.properties'),'utf8');assert.match(text,/# keep comment/);assert.match(text,/other.setting=keep/);
  const result=await detectAndroidEnvironment(options(root));assert.deepEqual(result.missing,[]);assert.equal(result.androidSdk,androidSdk);
});
