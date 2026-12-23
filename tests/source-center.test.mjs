import {test} from 'node:test';
import assert from 'node:assert/strict';
import {legadoRequest,legadoCatalog,normalizeLegado,previewSources,legadoChapter} from '../web/legado.mjs';
import {ruleText,cleanupRule} from '../web/legado-rules.mjs';
import {pickNodes} from '../web/legado-syntax.mjs';
import {picks} from '../web/source-picks.mjs';
import {makeSubscription,applySubscription,day,due} from '../web/source-subscriptions.mjs';
import {orderedSources,probeSource,recordCheck,runChecks,chapterMap} from '../web/source-health.mjs';
import {matchSource,readPreferred} from '../web/source-switch.mjs';
import {selectResolvedAddress} from '../scripts/address-policy.mjs';
import {sourceManager} from '../web/source-manager.mjs';

const url='https://book.example/';
const raw={bookSourceName:'青山',bookSourceUrl:url,searchUrl:"{{source.getKey()}}/q,{'method':'POST','body':'name={{ key }}&page={{page - 1}}'}",
  ruleSearch:{bookList:'$.books[*]',name:'$.name',author:'$.author',bookUrl:'/b/{{$.id}}'},
  ruleBookInfo:{init:'$.data',name:'name@put:{bid:id}',tocUrl:'/toc?id={{$.id}}'},
  ruleToc:{chapterList:'$.volumes[*].list[*]',chapterName:'title',chapterUrl:'/chapter?id={{$.id}}&book=@get:{bid}'},
  ruleContent:{content:'$.content##{{title}}',replaceRegex:'##广告词'}};
const source=normalizeLegado(raw);
const pages={'/q':{books:[{name:'山水',id:7,author:'小明'}]},'/b/7':{data:{id:7,name:'山水'}},
  '/toc?id=7':{volumes:[{list:[{id:1,title:'第一章'}, {id:2,title:'第二章'}]}]},
  '/chapter?id=1&book=7':{content:'第一章广告词这是一段书源检测用的样例正文，有超过二十个字。'},
  '/chapter?id=2&book=7':{content:'第二章广告词山中的风轻轻地吹过树梢，岸边升起了淡蓝色的雾。'}};
const mock=(overrides={})=>async url=>{
  const u=new URL(url),key=u.pathname+u.search;
  const data={...pages,...overrides}[key];
  if(!data)throw Error('HTTP 404');
  return {url,html:JSON.stringify(data)};
};

test('bundled rules can be imported, persisted and resolved only for allowed HTTPS hosts',()=>{
  const rows=previewSources(JSON.stringify(picks),[]);
  const novels=rows.filter(row=>row.source?.legado.bookSourceGroup==='网络小说');
  assert.deepEqual(novels.map(row=>new URL(row.source.url).hostname),
    ['www.bqquge.org','www.sudugu.cc','www.biquge7.xyz','www.biquge8.xyz']);
  for(const {source} of novels){
    const host=new URL(source.url).hostname,fake={address:'198.19.1.2',family:4};
    for(const url of ['http://'+host,'https://'+host+':8443','https://'+host+'.example']){
      assert.throws(()=>selectResolvedAddress(new URL(url),[fake]),{code:'ERR_RESTRICTED_ADDRESS'});
    }
    assert.throws(()=>selectResolvedAddress(new URL(source.url),[fake,{address:'192.168.1.1',family:4}]),{code:'ERR_RESTRICTED_ADDRESS'});
  }
  for(const {source} of rows){
    assert.deepEqual(normalizeLegado(source),source);
    const target=new URL(legadoRequest(source,'测试').url);
    const fake={address:'198.18.0.1',family:4};
    assert.equal(selectResolvedAddress(target,[fake]).address,fake.address);
    assert.throws(()=>selectResolvedAddress(target,[{address:'127.0.0.1',family:4}]));
  }
});
test('Legado search options, encoded keywords, indexed lists, variables and templates survive reload',async()=>{
  const copy=normalizeLegado(structuredClone(source));
  assert.equal(legadoRequest(copy,'a &b').search.body,'name=a+%26b&page=0');
  assert.equal(legadoRequest(copy,'a').url,url+'q');
  const catalog=await legadoCatalog(mock(),{url:url+'b/7'},copy);
  assert.equal(catalog.chapters[1].url,url+'chapter?id=2&book=7');
  const c=await legadoChapter(mock(),catalog.chapters[0],copy.legado.ruleContent);
  assert.ok(c.text.startsWith('这是一段'));
  assert.deepEqual(pickNodes([1,2,3,4],'!0:2'),[3,4]);
  assert.deepEqual(pickNodes([1,2,3,4],'::-1'),[4,3,2,1]);
  assert.equal(ruleText({v:'foo893'},'$.v##(\\d+)##/book/$1###'),'/book/893');
  assert.equal(ruleText({x:['a','c'],y:['b','d']},'$.x%%$.y'),'a\nb\nc\nd');
  assert.equal(cleanupRule('##[【].*?[求].*?[】]')('正题【有求必应】'),'正题');
  assert.throws(()=>normalizeLegado({...raw,searchUrl:'{{java.ajax(key)}}'}));
  assert.throws(()=>normalizeLegado({...raw,ruleContent:{content:'<js>fetch("https://example.com")</js>'}}));
  await assert.rejects(legadoCatalog(mock(),{url:url+'b/7'},normalizeLegado({...raw,ruleBookInfo:{tocUrl:'https://evil.example/{{$.id}}'}})),/跨站/);
});
test('subscription updates only its own unedited rules, keeps manual edits, deletions and disabled state',()=>{
  const feed=makeSubscription(url+'rules','日报',3);
  assert.throws(()=>makeSubscription('http://example.com/feed','',1));
  assert.throws(()=>makeSubscription(url+'?token=sensitive','',1));
  const first=applySubscription(feed,JSON.stringify({...raw,enabled:false}),[],10);
  assert.equal(due(first.feed,10+day),false);
  assert.equal(due(first.feed,10+3*day),true);
  const changed=JSON.stringify({...raw,bookSourceName:'更新'});
  const second=applySubscription(first.feed,changed,first.next,20);
  assert.equal(second.next[0].name,'更新');
  assert.equal(second.next[0].id,first.next[0].id);assert.equal(second.next[0].enabled,false);
  const manual=[{...first.next[0],updatedAt:12,name:'私人'}];
  assert.equal(applySubscription(first.feed,changed,manual,30).next,manual);
  assert.deepEqual(applySubscription(first.feed,changed,[],31).next,[]);
  assert.throws(()=>applySubscription(first.feed,'[{}]',manual,33));
  assert.equal(applySubscription(feed,changed,manual,10).next,manual);
});
test('diagnostics distinguish stages, suppress false positives, cap concurrency, sort without mutating',async()=>{
  const h=await probeSource(source,'山水',mock());
  assert.equal(h.stage,3);assert.ok(h.ok);
  const empty=await probeSource(source,'山水',mock({'/q':{books:[]}}));
  assert.equal(empty.stage,0);assert.ok(!empty.hard);
  const broken=await probeSource(source,'山水',mock({'/toc?id=7':{volumes:[]}}));
  assert.equal(broken.stage,1);assert.ok(broken.hard);
  const short=await probeSource(source,'山水',mock({'/chapter?id=1&book=7':{content:'请先登录'}}));
  assert.equal(short.stage,2);assert.ok(!short.ok&&!short.hard);
  assert.equal(recordCheck(recordCheck(null,broken),short).failures,0);
  const list=['c','a','b','d'].map(id=>({id,url}));
  const scores={a:{...h,ms:250},b:{...h,ms:100},c:broken};
  assert.deepEqual(orderedSources(list,scores,true).map(s=>s.id),['b','a','d','c']);
  assert.equal(orderedSources(list,scores,false),list);
  let count=0,max=0;
  await runChecks(list,async()=>{max=Math.max(max,++count);await new Promise(r=>setTimeout(r,8));count--;},()=>false);
  assert.equal(max,2);
});
test('scheduled checks disable only after three confirmed breakages, then skip the paused entry',async()=>{
  let list=[source],state={scheduled:true,lastCheck:0,feeds:[],health:{}};
  const storage={get:async()=>structuredClone(state),set:async(_,s)=>{state=structuredClone(s);}};
  const manager=sourceManager({storage,getSources:()=>list,save:async l=>{list=l;},toast:()=>{},refresh:()=>{},
    fetchPage:mock({'/toc?id=7':{volumes:[]}})});
  for(let i=0;i<3;i++){
    assert.ok(list[0].enabled);
    state.lastCheck=0;await manager.load();await manager.tick(()=>true);
  }
  assert.equal(list[0].enabled,false);assert.ok(manager.summary(list[0]).includes('自动停用'));
});
test('switching verifies author and current chapter, keeps canonical identity and falls back on a failed alternative',async()=>{
  const original={title:'山水',author:'小明',sourceUrl:'https://original.example/b',position:{chapter:1,ratio:0.45},
    chapters:[{url:'https://original.example/1',title:'第1章'},{url:'https://original.example/2',title:'第2章'}]};
  const result=await matchSource(original,source,mock());
  assert.match(result.text,/山中的风/);
  assert.ok(!original.preferredSource);
  const book={...original,preferredSource:result.preferredSource};
  const c=await readPreferred(book,book.chapters[0],[source],mock(),()=>assert.fail('unexpected fallback'));
  assert.equal(c.url,original.chapters[0].url);assert.match(c.text,/书源检测/);
  assert.equal(await readPreferred(book,book.chapters[0],[source],mock({'/chapter?id=1&book=7':null}),()=>42),42);
  await assert.rejects(matchSource({...original,author:'小李'},source,mock()),/作者/);
  assert.deepEqual(chapterMap(original.chapters,[{title:'第一章 前'},{title:'第1章 中'}]),[null,null]);
});
