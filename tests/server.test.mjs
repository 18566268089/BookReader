import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHandler} from '../scripts/http-handler.mjs';
const root=fileURLToPath(new URL('../web/',import.meta.url)),port=4173;
const create=fetchRemote=>createHandler({root,port,fetchRemote});
async function request(handler,url='/',options={}){
  const req={url,method:options.method||'GET',headers:{host:'127.0.0.1:4173',...options.headers},async *[Symbol.asyncIterator](){yield options.body||'';}};
  const result={};const res={writeHead(status,headers){result.status=status;result.headers=headers;},end(body){result.body=Buffer.isBuffer(body)?body.toString():body;}};
  await handler(req,res);return result;
}
test('server serves index, module, stylesheet and icon with correct MIME types',async()=>{
  const handler=create();
  for(const [url,mime] of [['/','text/html'],['/app.mjs','text/javascript'],['/styles.css','text/css'],['/icon.svg','image/svg+xml'],['/mobile-preview.html','text/html'],['/mobile-preview.mjs','text/javascript'],['/mobile-preview.css','text/css']]){const r=await request(handler,url);assert.equal(r.status,200,url);assert.ok(r.headers['Content-Type'].startsWith(mime));assert.ok(r.body.length>10);}
  const index=await request(handler);assert.match(index.body,/Content-Security-Policy/);assert.match(index.body,/frame-src 'none'/);
  const preview=await request(handler,'/mobile-preview.html');assert.match(preview.body,/frame-src 'self'/);assert.match(preview.body,/<iframe[^>]*src="\.\/index.html"/);assert.match(preview.body,/name="bookreader-mobile-preview"/);
});
test('server rejects invalid host, traversal, unknown files and unsupported methods',async()=>{
  const handler=create();
  assert.equal((await request(handler,'/',{headers:{host:'evil.invalid'}})).status,403);
  assert.equal((await request(handler,'/..%5Cpackage.json')).status,403);
  assert.equal((await request(handler,'/missing')).status,404);
  assert.equal((await request(handler,'/',{method:'PUT'})).status,405);
  const head=await request(handler,'/',{method:'HEAD'});assert.equal(head.status,200);assert.equal(head.body,'');
});
test('LAN bridge only accepts local same-origin application POST requests',async()=>{
  const handler=create(),headers={origin:'http://127.0.0.1:4173','x-bookreader':'1'};
  const options={method:'POST',headers,body:JSON.stringify({op:'stop',owner:crypto.randomUUID()})};
  for(const changes of [{method:'GET'},{headers:{}},{headers:{...headers,origin:'https://example.org'}},{headers:{...headers,host:'192.168.1.9:4173'}}])
    assert.equal((await request(handler,'/api/lan',{...options,...changes})).status,403);
  assert.equal((await request(handler,'/api/lan',options)).status,200);
});
test('fetch endpoint requires same origin and explicit application header',async()=>{
  const handler=create(async url=>({url,html:'<p>正文</p>'}));
  const headers={origin:'http://127.0.0.1:4173','x-bookreader':'1'};
  const options={method:'POST',headers,body:JSON.stringify({url:'https://example.com/'})};
  assert.equal((await request(handler,'/api/fetch',{...options,headers:{}})).status,403);
  assert.equal((await request(handler,'/api/fetch',{...options,headers:{...headers,origin:'https://evil.invalid'}})).status,403);
  const r=await request(handler,'/api/fetch',options);assert.equal(r.status,200);assert.equal(JSON.parse(r.body).html,'<p>正文</p>');
});
test('fetch endpoint forwards search form data to the desktop fetcher',async()=>{
  const url='https://books.example/search',search={referer:'https://books.example/',body:'key=%E4%B9%A6'};
  const handler=create(async (target,form)=>({target,form}));
  const result=await request(handler,'/api/fetch',{method:'POST',headers:{origin:'http://127.0.0.1:4173','x-bookreader':'1'},body:JSON.stringify({url,search})});
  assert.deepEqual(JSON.parse(result.body),{target:url,form:search});
});
test('fetch endpoint reports upstream errors, malformed JSON and oversized requests',async()=>{
  const handler=create(async()=>{throw new Error('测试网络错误');});const headers={origin:'http://127.0.0.1:4173','x-bookreader':'1'};
  const options={method:'POST',headers,body:'{"url":"https://example.com/"}'};
  let r=await request(handler,'/api/fetch',options);assert.equal(r.status,400);assert.match(r.body,/测试网络错误/);
  r=await request(handler,'/api/fetch',{...options,body:'not json'});assert.equal(r.status,400);
  r=await request(handler,'/api/fetch',{...options,body:'x'.repeat(8200)});assert.equal(r.status,400);assert.match(r.body,/请求过长/);
});

test('fetch endpoint retains restricted-address diagnostics for the reader',async()=>{
  const handler=create(async()=>{throw Object.assign(new Error('不允许抓取本机或内网地址（example.com → 127.0.0.1）'),{code:'ERR_RESTRICTED_ADDRESS'});});
  const result=await request(handler,'/api/fetch',{method:'POST',headers:{origin:'http://127.0.0.1:4173','x-bookreader':'1'},body:'{"url":"https://example.com/"}'});
  assert.equal(result.status,400);const body=JSON.parse(result.body);assert.equal(body.code,'ERR_RESTRICTED_ADDRESS');assert.match(body.error,/127\.0\.0\.1/);
});

test('status endpoint returns loaded backend build and forbids mutation',async()=>{
  const status={app:'bookreader',protocol:1,loadedBuild:'old',diskBuild:'new',projectId:'test-project',pid:12345};
  const handler=createHandler({root,port,getStatus:async()=>status});
  const result=await request(handler,'/api/status');assert.equal(result.status,200);assert.deepEqual(JSON.parse(result.body),status);assert.equal(result.headers['Cache-Control'],'no-store');
  assert.equal((await request(handler,'/api/status',{method:'POST'})).status,405);
  const unavailable=createHandler({root,port,getStatus:async()=>{throw new Error('filesystem');}});
  assert.equal((await request(unavailable,'/api/status')).status,503);
});
