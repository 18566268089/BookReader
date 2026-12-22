import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {prepareRelease} from '../scripts/prepare-release.mjs';
import {publish,tag,apkName,desktopName} from '../scripts/publish.mjs';

function repository(t){
  const root=mkdtempSync(path.join(tmpdir(),'bookreader-releases-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,stdio:'pipe'});
  const put=(file,text)=>writeFileSync(path.join(root,file),text);
  const set=(version,code)=>{
    put('package.json',JSON.stringify({version},null,2));
    put('web/release.mjs',"export const version='"+version+"';");
    put('android/app/build.gradle',"versionCode "+code+"\nversionName '"+version+"'");
  };
  function commit(){
    git('add','--','.');
    git('-c','user.name=Test','-c','user.email=test@example.org','-c','commit.gpgSign=false','commit','-m','test');
  }
  git('init','-q');
  mkdirSync(path.join(root,'web'));
  mkdirSync(path.join(root,'android/app'),{recursive:true});
  set('0.3.9',28);commit();git('-c','tag.gpgSign=false','tag','v0.3.9');
  return {root,put,set,commit,prepare:()=>prepareRelease(root)};
}

test('a completed local task advances patch and versionCode once, even across retries',t=>{
  const {root,prepare,put}=repository(t);
  assert.deepEqual(prepare(),{version:'0.3.9',code:28,changed:false});
  put('change.txt','new work');
  assert.deepEqual(prepare(),{version:'0.3.10',code:29,changed:true});
  assert.deepEqual(prepare(),{version:'0.3.10',code:29,changed:false});
  assert.match(readFileSync(path.join(root,'android/app/build.gradle'),'utf8'),/versionCode 29/);
});
test('main push with unchanged versions increments them, explicit higher versions are preserved',t=>{
  const {prepare,put,set,commit}=repository(t);
  put('change.txt','committed update');commit();
  assert.deepEqual(prepare(),{version:'0.3.10',code:29,changed:true});
  set('0.4.0',28);
  assert.deepEqual(prepare(),{version:'0.4.0',code:29,changed:true});
  set('0.4.0',35);
  assert.deepEqual(prepare(),{version:'0.4.0',code:35,changed:false});
  set('0.3.8',28);assert.throws(prepare,/落后/);
  put('package.json','{"version": "0.4.1"}');assert.throws(prepare,/统一/);
});
test('retrying the same published commit reuses the release without any writes',async()=>{
  const commit='1'.repeat(40);
  const assets=[apkName,apkName+'.sha256',desktopName,desktopName+'.sig'].map(name=>({name,size:10,digest:'sha256:'+'0'.repeat(64)}));
  const fetcher=async(url,opts)=>{
    assert.equal(opts.method||'GET','GET');
    if(url.endsWith('/releases/tags/'+tag))return Response.json({tag_name:tag,html_url:'existing',assets});
    if(url.includes('/commits/'))return Response.json({sha:commit});
    return Response.json({private:false});
  };
  const request={commit,token:'test-only',fetcher};
  assert.equal(await publish(request),'existing');
  assets.pop();
  await assert.rejects(publish(request),/缺少附件/);
});
