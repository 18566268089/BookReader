import test from 'node:test';
import assert from 'node:assert/strict';
import {githubRequest} from '../scripts/github.mjs';
import {publish,tag,sha256,exeNames,assetNames} from '../scripts/publish.mjs';
import {openRepository} from '../web/github.mjs';
import {generateKeyPairSync,sign} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {zipStore} from '../web/epub.mjs';
import {installBundle} from '../scripts/windows-update.mjs';

test('portable update verifies the installed key, stages a new folder and preserves the active version on failure',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'reader-update-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
  const key=publicKey.export({type:'spki',format:'der'});
  await fs.writeFile(path.join(dir,'release-public.der'),key);
  const zip=zipStore([['scripts/server.mjs','test'],['web/release.mjs',"export const version='1.0.0'"],['release-public.der',key]]);
  const signature=sign('sha256',zip,privateKey);
  await installBundle(dir,zip,signature,'1.0.0');
  const active=()=>fs.readFile(path.join(dir,'.updates','current'),'utf8');
  const target=await active();
  assert.equal(await fs.readFile(path.join(dir,'.updates',target,'scripts','server.mjs'),'utf8'),'test');
  await assert.rejects(installBundle(dir,zip,signature,'2.0.0'),/版本/);
  zip[0]^=1;await assert.rejects(installBundle(dir,zip,signature,'1.0.0'),/签名/);
  assert.equal(await active(),target);
});

test('only fixed endpoints are accepted and the release check sends no cloud credentials',async()=>{
  const config={op:'github',repo:'owner/vault',token:'test-only'};
  for(const path of ['../foo','objects/foo','https://example.com','index.json?query','snapshots/../foo']){
    await assert.rejects(githubRequest({...config,path},()=>assert.fail()),/无效/);
  }
  await githubRequest({...config,op:'latest'},async(url,init)=>{
    assert.ok(url.endsWith('/releases/latest'));assert.equal(init.headers.Authorization,undefined);
    return Response.json({tag_name:tag});
  });
});
test('private repository guard, token errors and invalid payloads prevent writes',async()=>{
  const cfg={repo:'test/cloud',token:'test-only'};
  await assert.rejects(openRepository(cfg,async()=>({status:200,data:{private:false}})),/私有/);
  let verified=false;
  const api=await openRepository(cfg,async(_,q)=>{
    if(!q.path&&!verified){verified=true;return {status:200,data:{private:true,full_name:cfg.repo,default_branch:'main'}};}
    return q.method==='PUT'?{status:422,data:{message:'invalid content'}}:{status:404};
  });
  await assert.rejects(api.get('index.json'),/令牌/);
  await assert.rejects(api.put('index.json','abc'),e=>!e.conflict);
});
test('draft is published only after all uploads and an exact digest match',async()=>{
  for(const good of [true,false]){
    const apk=Buffer.from('test-only'),commit='f'.repeat(40);let drafted=false,uploads=0,published=false;
    const fetcher=async(url,{method,body})=>{
      if(url.endsWith('/git/ref/tags/'+tag))return new Response(null,{status:404});
      if(url.endsWith('/commits/'+commit))return Response.json({sha:commit});
      if(url.endsWith('/releases')&&method==='POST'){drafted=JSON.parse(body).draft;return Response.json({id:19,draft:true});}
      if(url.startsWith('https://uploads.github.com/')){
        assert.equal(drafted,true);assert.equal(new URL(url).searchParams.get('name'),assetNames[uploads]);uploads++;
        return Response.json({size:body.length,digest:'sha256:'+(good?sha256(body):'0'.repeat(64))});
      }
      if(method==='PATCH'){assert.equal(uploads,8);published=true;return Response.json({draft:false,tag_name:tag,html_url:'published'});}
      return Response.json({private:false});
    };
    const executables=Object.fromEntries(exeNames.flatMap(name=>[[name,apk],[name+'.sig',apk]]));
    assert.equal(assetNames.length,8);
    const result=publish({apk,desktop:apk,signature:apk,executables,commit,token:'test-only',fetcher});
    if(good)assert.equal(await result,'published');else await assert.rejects(result,/校验失败/);
    assert.equal(published,good);
  }
});
