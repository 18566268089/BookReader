import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBookSource,sourceSearchUrl,collectSourceResults,collectDetailResult,searchBookSources} from '../web/book-sources.mjs';
import {createBookstore} from '../web/bookstore.mjs';
const source=(id,extra={})=>normalizeBookSource({id,name:id,url:`https://${id}.example/`,...extra});

test('Sudugu homepage sources automatically use the verified search parameters',()=>{
  const config=source('sudu',{url:'https://www.sudugu.cc/'});
  const url=new URL(sourceSearchUrl(config,'凡人修仙传'));
  assert.equal(url.pathname,'/modules/article/search.php');
  assert.equal(url.searchParams.get('searchkey'),'凡人修仙传');
  assert.equal(url.searchParams.get('action'),'login');
  assert.equal(url.searchParams.get('searchtype'),'articlename');
  assert.equal(sourceSearchUrl({...config,searchUrl:'/?custom={keyword}'},'凡人'),'https://www.sudugu.cc/?custom=%E5%87%A1%E4%BA%BA');
  assert.equal(sourceSearchUrl(source('fake',{url:'https://sudugu.cc.other.example/'}),'凡人'),null);
});
test('redirects directly to a matching book detail page produce a result for that page',()=>{
  const config=source('sudu',{url:'https://www.sudugu.cc/'});
  const result=collectDetailResult({title:'凡人修仙传',author:'忘语',chapterCount:10,selfLink:true},'https://www.sudugu.cc/191/',config,'凡人修仙传');
  assert.equal(result.url,'https://www.sudugu.cc/191/');assert.equal(result.title,'凡人修仙传');
  assert.equal(collectDetailResult({title:'凡人修仙传',chapterCount:10,selfLink:true},config.url,config,'凡人'),null);
  assert.equal(collectDetailResult({title:'其他书',chapterCount:10,selfLink:true},'https://www.sudugu.cc/191/',config,'凡人'),null);
  assert.equal(collectDetailResult({title:'凡人',chapterCount:10},'https://www.sudugu.cc/191/',config,'凡人'),null);
});
test('a separate search-page link is followed before discovering the GET form',async()=>{
  const calls=[];
  const state=await searchBookSources([source('one')],'小说',{
    fetchPage:async url=>{calls.push(url);return {url,html:calls.length===1?'home':calls.length===2?'form':'results'};},
    parsePage:html=>html==='home'?{results:[],searchPageUrl:'https://one.example/find'}:html==='form'?{results:[],form:{method:'get',action:'/find',queryName:'q'}}:{results:[{title:'小说',url:'https://one.example/book'}]}
  });
  assert.equal(calls.length,3);assert.equal(calls[1],'https://one.example/find');
  assert.equal(new URL(calls[2]).searchParams.get('q'),'小说');assert.equal(state.results.length,1);
});
test('search entry discovery never follows an external website',async()=>{
  const calls=[];
  const state=await searchBookSources([source('one')],'小说',{fetchPage:async url=>{calls.push(url);return {url,html:'home'};},parsePage:()=>({results:[],searchPageUrl:'https://outside.example/search'})});
  assert.equal(calls.length,1);assert.equal(state.statuses[0].state,'error');
});
test('a Sudugu redirect result is retained and a miss explains the full-title restriction',async()=>{
  const config=source('sudu',{url:'https://www.sudugu.cc/'});
  const options={fetchPage:async()=>({url:'https://www.sudugu.cc/191/',html:'book'}),parsePage:(_html,url)=>({results:[{title:'凡人修仙传',url}]})};
  const state=await searchBookSources([config],'凡人修仙传',options);
  assert.equal(state.results[0].url,'https://www.sudugu.cc/191/');
  const empty=await searchBookSources([config],'凡人',{...options,parsePage:()=>({results:[]})});
  assert.match(empty.statuses[0].message,/完整书名/);
});

test('source settings normalize plain site links and retain optional selectors',()=>{
  const value=normalizeBookSource({url:'https://books.example',selectors:{content:'#content'}});
  assert.equal(value.name,'books.example');assert.equal(value.url,'https://books.example/');
  assert.equal(value.selectors.content,'#content');assert.equal(value.enabled,true);
  for(const url of ['javascript:alert(1)','file:///a','https://user:password@books.example'])assert.throws(()=>normalizeBookSource({url}));
  assert.throws(()=>normalizeBookSource({id:'"><script>',url:value.url}));
});
test('search templates encode terms and must stay on the configured website',()=>{
  const config=source('one',{searchUrl:'/search?q={keyword}&type=book'});
  const url=new URL(sourceSearchUrl(config,'山 海&星'));
  assert.equal(url.searchParams.get('q'),'山 海&星');assert.equal(url.searchParams.get('type'),'book');
  assert.throws(()=>source('one',{searchUrl:'https://other.example/?q={keyword}'}));
  assert.throws(()=>source('one',{searchUrl:'/search'}));
});
test('automatic GET search preserves hidden form parameters and rejects foreign actions',()=>{
  const config=source('one');
  const form={method:'get',action:'/search',queryName:'searchkey',fields:[['type','novel']]};
  const url=new URL(sourceSearchUrl(config,'书名',form));
  assert.equal(url.searchParams.get('searchkey'),'书名');assert.equal(url.searchParams.get('type'),'novel');
  assert.equal(sourceSearchUrl(config,'书名',{...form,method:'post'}),null);
  assert.equal(sourceSearchUrl(config,'书名',{...form,action:'https://ad.example/'}),null);
});
test('POST discovery handles separate search pages, GBK keywords and hidden values',async()=>{
  const requests=[];
  const state=await searchBookSources([source('one')],'书 &星',{
    fetchPage:async (url,search)=>{requests.push({url,search});return {url,html:String(requests.length)};},
    parsePage:html=>html==='1'?{searchPageUrl:'/entry'}:html==='2'?{form:{method:'post',action:'/find',charset:'gb2312',queryName:'q',fields:[['type','novel']]}}:{results:[{title:'书 &星'}]}
  });
  assert.equal(requests[2].url,'https://one.example/find');
  assert.equal(requests[2].search.referer,'https://one.example/entry');
  assert.equal(requests[2].search.body.toUpperCase(),'TYPE=NOVEL&Q=%CA%E9+%26%D0%C7');
  assert.equal(state.results.length,1);
});
test('book links match title or author, deduplicate URLs and exclude navigation and chapters',()=>{
  const records=[{title:'《山海》',href:'/book/1',author:'李明'},
    {title:'山海',href:'/book/1'},{title:'山海',href:'https://ad.example/book'},
    {title:'第1章 山海',href:'/chapter/1'},{title:'下一页',href:'/next',context:'山海'},
    {title:'另一部作品',author:'李明',href:'/book/2'},{title:'恶意链接',href:'javascript:alert(1)',context:'山海'}];
  assert.deepEqual(collectSourceResults(records,'https://one.example/',source('one'),'山海').map(r=>r.url),['https://one.example/book/1']);
  assert.equal(collectSourceResults(records,'https://one.example/',source('one'),'李明').length,2);
});
test('search isolates failures, limits concurrency and keeps source priority order',async()=>{
  const sources=['one','two','three'].map(id=>source(id,{searchUrl:'/search?q={keyword}'}));
  let active=0,maxActive=0,release;
  const gate=new Promise(resolve=>release=resolve);
  const result=await searchBookSources(sources,'小说',{
    fetchPage:async url=>{active++;maxActive=Math.max(maxActive,active);if(url.includes('one.'))await gate;else release();active--;if(url.includes('two.'))throw new Error('网络错误');return {url,html:'ok'};},
    parsePage:(_html,url,s)=>({results:[{sourceId:s.id,title:'小说',url}],form:null})
  });
  assert.equal(maxActive,2);assert.deepEqual(result.results.map(r=>r.sourceId),['one','three']);
  assert.equal(result.statuses[1].state,'error');
});
test('plain links discover a search form before requesting matching results',async()=>{
  const calls=[];
  const result=await searchBookSources([source('one')],'小说',{fetchPage:async url=>{calls.push(url);return {url,html:calls.length===1?'home':'results'};},
    parsePage:(html,_url,s)=>html==='home'?{results:[],form:{method:'get',action:'/search',queryName:'q',fields:[]}}:{results:[{sourceId:s.id,title:'小说',url:'https://one.example/book'}]}});
  assert.equal(calls.length,2);assert.equal(new URL(calls[1]).searchParams.get('q'),'小说');assert.equal(result.results.length,1);
});
test('static source pages can supply matches without any search endpoint',async()=>{
  let calls=0;const result=await searchBookSources([source('one')],'小说',{fetchPage:async url=>{calls++;return {url,html:'index'};},parsePage:()=>({form:null,results:[{title:'小说'}]})});
  assert.equal(calls,1);assert.equal(result.results.length,1);
});
test('cancelled searches stop scheduling remaining sources and suppress late updates',async()=>{
  let stop=false,updates=0,calls=0;
  await searchBookSources(['one','two','three'].map(id=>source(id,{searchUrl:'/?q={keyword}'})),'小说',{
    shouldStop:()=>stop,onUpdate:()=>updates++,fetchPage:async()=>{calls++;stop=true;return {html:''};},parsePage:()=>{throw new Error('must not parse after cancellation');}
  });
  assert.equal(calls,1);assert.equal(updates,1);
});
test('source management persists enable state and priority across reloads',async()=>{
  let saved=[source('one'),source('two')];
  const storage={get:async()=>saved,set:async(_key,value)=>{saved=structuredClone(value);}};
  const options={storage,isVisible:()=>false};
  const store=createBookstore(options);await store.load();
  await store.actions['store-up']({dataset:{id:'two'}});
  await store.actions['store-toggle']({dataset:{id:'two'}});
  const restored=createBookstore(options);await restored.load();
  assert.deepEqual(restored.sources.map(s=>s.id),['two','one']);assert.equal(restored.sources[0].enabled,false);
  await restored.actions['store-delete']({dataset:{id:'one'}});assert.equal(saved.length,1);
});
