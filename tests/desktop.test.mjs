import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {generateKeyPairSync,sign} from 'node:crypto';
import {desktopProtocol,origin} from '../desktop/protocol.mjs';
import {downloadUpdate} from '../desktop/update.mjs';
import {sha256} from '../scripts/publish.mjs';
import {releaseInfo,version,windowsExeName} from '../web/release.mjs';

test('desktop loads packaged content and routes private requests with no external listener',async()=>{
  const root=fileURLToPath(new URL('../web/',import.meta.url));
  let calls=0;
  const send=desktopProtocol(root,async req=>{calls++;return {operation:req.op};});
  const page=await send(new Request(origin+'/'));
  assert.match(await page.text(),/app\.mjs/);
  const status=await (await send(new Request(origin+'/api/status'))).json();
  assert.equal(status.loadedBuild,version);
  const post=(extra={},url=origin)=>send(new Request(url+'/api/github',{method:'POST',
    headers:{'X-BookReader':'1',...extra},body:JSON.stringify({op:'latest'})}));
  assert.deepEqual(await (await post()).json(),{operation:'latest'});
  assert.equal((await post({origin})).status,200);
  assert.equal((await post({origin:'https://other.example'})).status,403);
  assert.equal((await post({},'https://other.example')).status,403);
  assert.equal((await post({'X-BookReader':''})).status,403);
  assert.equal(calls,2);
  assert.equal((await send(new Request(origin+'/desktop/main.mjs'))).status,404);
});

test('Windows editions select separate signed updates and reject tampered files before installation',async()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
  const next='80.0.1';
  const bytes=Buffer.from('MZ-reader');
  const signature=sign('sha256',bytes,privateKey);
  const assets=['setup','portable'].flatMap(kind=>{
    const name=windowsExeName(kind,next);
    return [{name,size:bytes.length,digest:'sha256:'+sha256(bytes)},{name:name+'.sig'}];
  });
  const release={tag_name:'v'+next,assets};
  for(const kind of ['setup','portable']){
    const name=windowsExeName(kind,next);
    const info=releaseInfo(release,version,kind);
    assert.equal(info.url,'https://github.com/18566268089/BookReader/releases/download/v'+next+'/'+name);
    assert.equal(releaseInfo(release,next,kind),null);
    assert.throws(()=>releaseInfo({...release,assets:assets.filter(a=>a.name!==name+'.sig')},version,kind),/签名/);
    const request=(data,sig)=>downloadUpdate(release,kind,publicKey,async url=>new Response(url.endsWith('.sig')?sig:data));
    assert.deepEqual((await request(bytes,signature)).data,bytes);
    await assert.rejects(request(Buffer.alloc(bytes.length),signature),/摘要/);
    await assert.rejects(request(bytes,Buffer.alloc(signature.length)),/签名/);
    await assert.rejects(request(Buffer.alloc(bytes.length+1),signature),/过大/);
  }
});
