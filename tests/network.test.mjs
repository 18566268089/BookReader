import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {gzipSync,brotliCompressSync,deflateSync} from 'node:zlib';
import {isPublicAddress,isFakeIpAddress,selectResolvedAddress,validateTarget} from '../scripts/address-policy.mjs';
import {createPageFetcher} from '../scripts/network.mjs';

const record=address=>({address,family:address.includes(':')?6:4});
const source=new URL('https://www.bqquge.org/168/1890160');

test('IPv4 policy uses exact reserved prefixes and keeps neighboring public addresses',()=>{
  for(const address of ['203.0.112.8','203.0.114.8','198.51.99.8','198.51.101.8','192.0.1.8','192.0.3.8','198.17.0.8','198.20.0.8'])assert.equal(isPublicAddress(address),true,address);
  for(const address of ['203.0.113.8','198.51.100.8','192.0.0.8','192.0.2.8','198.18.0.1','198.19.255.254'])assert.equal(isPublicAddress(address),false,address);
  for(const address of ['::1','fe80::1%1','fc00::1','2001:0db8::1','2001:0000::1','2002:7f00:1::'])assert.equal(isPublicAddress(address),false,address);
});

test('Fake-IP compatibility is restricted to known HTTPS sources and DNS results',()=>{
  const fake=record('198.18.7.42');
  assert.equal(isFakeIpAddress(fake.address),true);
  assert.deepEqual(selectResolvedAddress(source,[fake]),fake);
  assert.deepEqual(selectResolvedAddress(new URL('https://bqquge.org/'),[record('198.19.1.2')]),record('198.19.1.2'));
  for(const url of ['http://www.bqquge.org/','https://other.invalid/','https://www.bqquge.org.evil.invalid/','https://198.18.7.42/']){
    assert.throws(()=>selectResolvedAddress(new URL(url),[fake]),error=>error.code==='ERR_RESTRICTED_ADDRESS',url);
  }
  assert.throws(()=>validateTarget(new URL('https://198.18.7.42/')),/内网/);
});

test('known sources still reject loopback, LAN and mixed unsafe DNS answers',()=>{
  for(const address of ['127.0.0.1','10.0.0.1','192.168.1.1','169.254.169.254','::1','fd00::1']){
    assert.throws(()=>selectResolvedAddress(source,[record(address)]),/内网/);
    assert.throws(()=>selectResolvedAddress(source,[record('198.18.7.42'),record(address)]),/内网/);
  }
  assert.equal(selectResolvedAddress(source,[record('198.18.7.42'),record('8.8.8.8')]).address,'8.8.8.8');
  assert.throws(()=>selectResolvedAddress(source,[record('127.0.0.1')]),/www\.bqquge\.org → 127\.0\.0\.1/);
});

function mockFetcher({dnsAnswers,responses}){
  const calls=[];
  function get(url,options,onResponse){
    const req=new EventEmitter();let destroyed=false;
    req.destroy=error=>{if(destroyed)return;destroyed=true;if(error)req.emit('error',error);req.emit('close');};
    const call={url:url.href,options};
    req.end=body=>{call.body=body;};
    calls.push(call);
    queueMicrotask(()=>options.lookup(url.hostname,{all:true},(error,selected)=>{
      if(error){req.destroy(error);return;}
      calls.at(-1).selected=selected;
      const result=responses[url.href]||{status:200,body:'<html><body>测试正文</body></html>'};
      const res=new PassThrough();res.statusCode=result.status;res.headers={'content-type':'text/html; charset=utf-8',...(result.headers||{}),...(result.location?{location:result.location}:{})};
      res.on('end',()=>req.emit('close'));onResponse(res);res.end(result.body||'');
    }));
    return req;
  }
  const fetchPage=createPageFetcher({
    lookup(host,options,callback){callback(null,(dnsAnswers[host]||['8.8.8.8']).map(record));},
    httpGet:get,httpsGet:get,httpRequest:get,httpsRequest:get
  });
  return {fetchPage,calls};
}

test('source lists and JSON API pages are returned as text',async()=>{
  for(const type of ['application/json; charset=utf-8','application/vnd.books+json']){
    const body='[{"name":"长河"}]';
    const {fetchPage}=mockFetcher({dnsAnswers:{},responses:{[source.href]:{status:200,body,headers:{'content-type':type}}}});
    assert.equal((await fetchPage(source.href)).html,body);
  }
});

test('POST searches keep the encoded body only on same-origin 307/308 and follow 302/303 as GET',async()=>{
  const start='https://books.example/search',search={referer:'https://books.example/',body:'key=%E4%B9%A6&type=title'};
  for(const status of [302,303,307,308]){
    const {fetchPage,calls}=mockFetcher({dnsAnswers:{},responses:{[start]:{status,location:'/results'}}});
    const page=await fetchPage(start,search);
    assert.equal(page.url,'https://books.example/results');
    assert.equal(calls[0].options.method,'POST');
    assert.equal(calls[0].options.headers['Content-Type'],'application/x-www-form-urlencoded');
    assert.equal(calls[0].body,search.body);
    assert.equal(calls[1].options.method,status>=307?'POST':'GET');
    assert.equal(calls[1].body,status>=307?search.body:undefined);
  }
  const {fetchPage,calls}=mockFetcher({dnsAnswers:{},responses:{[start]:{status:307,location:'https://other.example/'}}});
  await assert.rejects(fetchPage(start,search),/同源/);
  await assert.rejects(fetchPage(start,{...search,body:'x='.padEnd(4097,'a')}),/格式/);
  assert.equal(calls.length,1);
});

test('HTTPS fetch succeeds with synthetic DNS while preserving original host and TLS defaults',async()=>{
  const {fetchPage,calls}=mockFetcher({dnsAnswers:{'www.bqquge.org':['198.18.7.42']},responses:{}});
  const page=await fetchPage(source.href);
  assert.match(page.html,/测试正文/);assert.equal(page.url,source.href);
  assert.equal(calls[0].url,source.href);assert.equal(calls[0].selected[0].address,'198.18.7.42');
  assert.notEqual(calls[0].options.rejectUnauthorized,false);
  assert.equal(calls[0].options.servername,undefined);
});

test('Sudugu search and directory accept proxy DNS only for exact HTTPS hosts',async()=>{
  const start='https://www.sudugu.cc/modules/article/search.php?searchkey=abc&action=login&searchtype=articlename';
  const dnsAnswers={'www.sudugu.cc':['198.18.0.46'],'sudugu.cc':['198.19.2.3']};
  const {fetchPage,calls}=mockFetcher({dnsAnswers,responses:{[start]:{status:302,location:'https://sudugu.cc/191/'}}});
  assert.equal((await fetchPage(start)).url,'https://sudugu.cc/191/');
  assert.equal(calls[0].selected[0].address,'198.18.0.46');
  assert.ok(calls.every(c=>c.options.rejectUnauthorized!==false));
  const fake=record('198.18.0.46');
  for(const u of ['http://www.sudugu.cc/','https://sudugu.cc:80/','https://www.sudugu.cc.example/','https://198.18.0.46/'])
    assert.throws(()=>selectResolvedAddress(new URL(u),[fake]),/内网/);
  assert.throws(()=>selectResolvedAddress(new URL(start),[fake,record('192.168.1.1')]),/内网/);
});

test('redirects revalidate destination hosts and protocols',async()=>{
  const {fetchPage,calls}=mockFetcher({dnsAnswers:{'www.bqquge.org':['198.18.7.42'],'other.invalid':['198.18.7.43']},responses:{[source.href]:{status:302,location:'https://other.invalid/chapter'}}});
  await assert.rejects(()=>fetchPage(source.href),error=>error.code==='ERR_RESTRICTED_ADDRESS');assert.equal(calls.length,2);
  const local=mockFetcher({dnsAnswers:{},responses:{[source.href]:{status:302,location:'http://127.0.0.1/'}}});
  await assert.rejects(()=>local.fetchPage(source.href),/内网/);assert.equal(local.calls.length,1);
  const downgrade=mockFetcher({dnsAnswers:{'www.bqquge.org':['198.18.7.42']},responses:{[source.href]:{status:302,location:'http://www.bqquge.org/chapter'}}});
  await assert.rejects(()=>downgrade.fetchPage(source.href),/内网/);
});

test('chapter responses decode gzip, deflate and brotli even when identity was requested',async()=>{
  const html='<html><head><title>第45章 测试</title></head><body><div class="reading-content">'+('这是解压后的中文正文，应该按 HTML 正常解析。'.repeat(20))+'</div></body></html>';
  for(const [encoding,compress] of [['gzip',gzipSync],['deflate',deflateSync],['br',brotliCompressSync]]){
    const {fetchPage,calls}=mockFetcher({dnsAnswers:{},responses:{[source.href]:{status:200,body:compress(Buffer.from(html)),headers:{'content-encoding':encoding}}}});
    const result=await fetchPage(source.href);assert.equal(result.html,html,encoding);assert.equal(calls[0].options.headers.Referer,'https://www.bqquge.org/168/');
  }
});

test('malformed compressed HTML is reported as a transport error',async()=>{
  const {fetchPage}=mockFetcher({dnsAnswers:{},responses:{[source.href]:{status:200,body:'not gzip',headers:{'content-encoding':'gzip'}}}});
  await assert.rejects(()=>fetchPage(source.href),/header|gzip|compression/i);
});

test('decompression enforces the decoded size limit',async()=>{
  const {fetchPage}=mockFetcher({dnsAnswers:{},responses:{[source.href]:{status:200,body:gzipSync(Buffer.alloc(4*1024*1024+1,65)),headers:{'content-encoding':'gzip'}}}});
  await assert.rejects(()=>fetchPage(source.href),/解压后超过 4 MB/);
});
