import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SearchPageCache} from '../web/search-page-cache.mjs';
import {createBookstore} from '../web/bookstore.mjs';

test('successful redirected search pages are reused for both search URL and final book URL',async()=>{
  const cache=new SearchPageCache();let calls=0;
  const fetch=async()=>{calls++;return {url:'https://www.sudugu.cc/220/',html:'directory'};};
  await cache.fetch('https://www.sudugu.cc/search?q=book',fetch);
  assert.equal((await cache.fetch('https://www.sudugu.cc/220/#dir',fetch)).html,'directory');
  await cache.fetch('https://www.sudugu.cc/search?q=book',fetch);assert.equal(calls,1);
});
test('failed requests are not cached and can be retried',async()=>{
  const cache=new SearchPageCache();let calls=0;
  const fetch=async()=>{if(++calls===1)throw new Error('HTTP 500');return {html:'ok'};};
  await assert.rejects(()=>cache.fetch('https://books.example/1/',fetch),/500/);
  assert.equal((await cache.fetch('https://books.example/1/',fetch)).html,'ok');assert.equal(calls,2);
});
test('cache eviction is bounded and retains the newest successful responses',()=>{
  const cache=new SearchPageCache();
  for(let i=0;i<13;i++)cache.remember(`https://books.example/${i}`,{html:'ok'});
  assert.equal(cache.pages.size,12);assert.equal(cache.get('https://books.example/0'),undefined);
  assert.equal(cache.get('https://books.example/12').html,'ok');
  cache.remember('https://books.example/large',{html:'x'.repeat(4*1024*1024+1)});
  assert.equal(cache.get('https://books.example/large'),undefined);
});
test('catalog pagination fetches missing pages while reusing the successful first page',async()=>{
  const cache=new SearchPageCache();cache.remember('https://books.example/search',{url:'https://books.example/book/',html:'first'});
  const calls=[],fetch=async url=>{calls.push(url);return {url,html:'second'};};
  assert.equal((await cache.fetch('https://books.example/book/',fetch)).html,'first');
  assert.equal((await cache.fetch('https://books.example/book/?page=2',fetch)).html,'second');
  assert.deepEqual(calls,['https://books.example/book/?page=2']);
});
test('search only repairs a confirmed badge for the matching online URL and blocks repeat adds',async()=>{
  const previous=globalThis.document,url='https://www.sudugu.cc/191/';
  const books=[
    {online:true,sourceUrl:url,title:'万字 凡人修仙传',position:{chapter:8},notes:[{text:'保留'}]},
    {online:true,sourceUrl:url+'different',title:'万字凡人修仙传'},
    {online:true,sourceUrl:url+'real',title:'万字长书'},
    {title:'万字凡人修仙传'}
  ];
  const source={id:'sudu',name:'速读谷',url:'https://www.sudugu.cc/'};
  const saved=[];let catalogs=0;
  const store=createBookstore({
    storage:{get:async()=>[source],save:async b=>saved.push(structuredClone(b))},getBooks:()=>books,
    isVisible:()=>false,fetchPage:async()=>({url,html:'page'}),
    parseSearchPage:()=>({results:[{sourceId:'sudu',title:'凡人修仙传',url},{sourceId:'sudu',title:'万字长书',url:url+'real'}]}),
    getCatalog:async()=>{catalogs++;return {};},onImport:async()=>{}
  });
  globalThis.document={querySelector:s=>s==='#store-query'?{value:'凡人修仙传'}:null};
  try{
    await store.load();await store.actions['store-search']();await store.actions['store-search']();
    assert.deepEqual(saved,[{online:true,sourceUrl:url,title:'凡人修仙传',position:{chapter:8},notes:[{text:'保留'}]}]);
    assert.deepEqual(books.map(b=>b.title),['凡人修仙传','万字凡人修仙传','万字长书','万字凡人修仙传']);
    await store.actions['store-import']({dataset:{source:'sudu',url}});
    assert.equal(catalogs,0);
    books.shift();
    await store.actions['store-import']({dataset:{source:'sudu',url}});
    assert.equal(catalogs,1);
  }finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});

test('bookstore imports a direct search hit without requesting that page again',async()=>{
  const previous=globalThis.document;let requests=0,imported;
  globalThis.document={querySelector:selector=>selector==='#store-query'?{value:'凡人修仙传'}:null};
  const source={id:'sudu',name:'速读谷',url:'https://www.sudugu.cc/'};
  const store=createBookstore({storage:{get:async()=>[source]},isVisible:()=>false,
    fetchPage:async()=>{if(++requests>1)throw new Error('HTTP 500');return {url:'https://www.sudugu.cc/220/',html:'successful directory'};},
    parseSearchPage:()=>({results:[{sourceId:'sudu',title:'凡人修仙传',url:'https://www.sudugu.cc/220/'}]}),
    getCatalog:async(fetch,url)=>{const response=await fetch(url);assert.equal(response.html,'successful directory');return {title:'凡人修仙传',chapters:[{title:'第一章',url:url+'1.html'}]};},
    onImport:async book=>{imported=book;}});
  try{
    await store.load();await store.actions['store-search']();
    await store.actions['store-import']({dataset:{source:'sudu',url:'https://www.sudugu.cc/220/'}});
    assert.equal(requests,1);assert.equal(imported.title,'凡人修仙传');
  }finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});
