import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBookSource,searchBookSources} from '../web/book-sources.mjs';
import {previewSources,mergeSources,legadoRequest,legadoCatalog,legadoChapter} from '../web/legado.mjs';
import {ruleText,ruleList} from '../web/legado-rules.mjs';
import {mergeLibrary,prepareLibrary} from '../web/lan-library.mjs';
import {onlineBookFromCatalog,createOnlineChapterLoader} from '../web/online-reader.mjs';
import {createBookstore} from '../web/bookstore.mjs';

const url='https://reader.example/';
const raw={bookSourceUrl:url,bookSourceName:'远山',bookSourceType:0,
  searchUrl:'/find?q={{key}}&page={{page}}',
  ruleSearch:{bookList:'$.data[*]',name:'$.title',author:'$.author##^作者[:：]\\s*',bookUrl:'$.url'},
  ruleBookInfo:{name:'$.name',tocUrl:'$.toc'},
  ruleToc:{chapterList:'$.chapters[*]',chapterName:'$.name',chapterUrl:'$.url',nextTocUrl:'$.next'},
  ruleContent:{content:'$.body',nextContentUrl:'$.next'}};
const source=normalizeBookSource(raw);
const mock=data=>async url=>({url,html:JSON.stringify(data)});

test('Legado preview isolates invalid rows, ignores optional browser settings and keeps old sources intact',()=>{
  const old=normalizeBookSource({url,enabled:false});
  const [item,dup,bad,script,header,cross,login,re,novel]=previewSources(JSON.stringify([
    {...raw,enabledCookieJar:true,header:'{"User-Agent":"custom"}',ignored:'unused'},raw,null,
    {...raw,ruleContent:{content:'@js:foo()'}},{...raw,header:{Cookie:'never store'}},
    {...raw,searchUrl:'https://other.example/q={{key}}'},{...raw,loginUrl:'/login'},
    {...raw,ruleContent:{content:'$.body##(a+)+'}},{...raw,bookSourceType:1}
  ]),[old]);
  assert.equal(item.previous,old);assert.ok(item.warning);
  assert.doesNotMatch(JSON.stringify(item.source),/custom|unused|Cookie/);
  assert.match(dup.error,/重复/);assert.match(bad.error,/bookSourceUrl/);assert.match(script.error,/脚本/);
  assert.match(header.error,/请求头/);assert.match(cross.error,/跨站/);
  assert.match(login.error,/登录/);assert.match(re.error,/正则/);assert.match(novel.error,/文字/);
  const [updated]=mergeSources([old],[item],42);
  assert.equal(updated.id,old.id);assert.equal(updated.enabled,false);assert.equal(updated.updatedAt,42);
  assert.deepEqual(normalizeBookSource(JSON.parse(JSON.stringify(updated))),updated);
  assert.throws(()=>mergeSources([updated],[item]),/变化/);
  assert.equal(old.legado,undefined);
  assert.throws(()=>previewSources('[]',[]),/1000/);
  assert.throws(()=>previewSources('{bad}',[]),/JSON/);
  assert.throws(()=>mergeSources(Array(100).fill({url:'https://other.example/'}),[{source}]),/100/);
});

test('Legado GET and POST keep the query encoded and restrict template options',()=>{
  assert.equal(legadoRequest(source,'书 &+').url,url+'find?q=%E4%B9%A6%20%26%2B&page=1');
  const post=normalizeBookSource({...raw,searchUrl:'{{baseUrl}}/find,{"method":"POST","body":"kw={{key}}&p={{page}}","charset":"gbk"}'});
  const req=legadoRequest(post,'中 +&');
  assert.equal(req.url,url+'find');assert.equal(req.search.body.toLowerCase(),'kw=%d6%d0+%2b%26&p=1');
  assert.equal(req.search.referer,url);
  for(const searchUrl of ['{{key}}/{{java.foo()}}','/q,{"method":"PUT","body":"q={{key}}"}','@js:foo({{key}})','/q?x={{key}},{"headers":{}}'])
    assert.throws(()=>normalizeBookSource({...raw,searchUrl}));
});

test('Legado JSON search, details, multipage catalog and chapter survive restart and offline reopening',async()=>{
  const pages={
    '/find':{data:[{title:'长河',author:'作者： 远山',url:'/book'},{title:'副本',url:'/book'},{title:'外站',url:'https://other.example/'}]},
    '/book':{name:'长河记',toc:'toc/1'},
    '/toc/1':{chapters:[{name:'一',url:'/one'}],next:'2'},
    '/toc/2':{chapters:[{name:'一',url:'/one'},{name:'二',url:'/two'}]},
    '/one':{body:'<p>风起</p><p>云来</p>',next:'/more'},'/more':{body:'雨落'}
  };
  const fetchPage=async url=>mock(pages[new URL(url).pathname])(url);
  const store=createBookstore({storage:{get:async()=>JSON.parse(JSON.stringify([source]))}});
  await store.load();
  const {results,statuses}=await searchBookSources(store.sources,'长河',{fetchPage});
  assert.equal(statuses[0].state,'done');assert.equal(results.length,1);assert.equal(results[0].author,'远山');
  const catalog=await legadoCatalog(fetchPage,results[0],source);
  assert.equal(catalog.title,'长河记');assert.deepEqual(catalog.chapters.map(c=>c.title),['一','二']);
  const book=onlineBookFromCatalog(catalog,null,{content:{legado:source.legado.ruleContent}});
  const load=createOnlineChapterLoader((c,s)=>legadoChapter(fetchPage,c,s.legado));
  assert.equal((await load(book,0)).text,'风起\n\n云来\n\n雨落');
  const offline=createOnlineChapterLoader(()=>assert.fail('offline should use cache'));
  assert.equal((await offline(structuredClone(book),0)).text,book.chapters[0].text);
});

test('Legado refuses pagination loops, invalid values and off-site chapter links',async()=>{
  const book={url,title:'测试'},chapter={url,title:'第一章'};
  await assert.rejects(legadoCatalog(mock({next:url}),book,source),/重复/);
  await assert.rejects(legadoCatalog(mock({chapters:[{name:'一',url:'//external.example/1'}]}),book,source),/跨站/);
  await assert.rejects(legadoChapter(mock({body:'正文',next:url}),chapter,raw.ruleContent),/重复/);
  await assert.rejects(legadoChapter(mock({}),chapter,raw.ruleContent),/正文/);
  assert.equal(ruleText({list:[{key:'内容'}]},'$.missing||@json:$.list[-1].key'),'内容');
  assert.deepEqual(ruleList({items:[1,2]},'-$.items[*]'),[2,1]);
});

test('simple content replacements clean fragments and reject unsafe or empty replacements',async()=>{
  const rules={content:'$.body##前缀',replaceRegex:'##请收藏本站##'};
  const page=mock({body:'前缀一段正文。请收藏本站'});
  const result=await legadoChapter(page,{url},rules);
  assert.equal(result.text,'一段正文。');
  for(const replaceRegex of ['##(a+)+','##.*','##@js:foo','##正文##$1'])
    assert.throws(()=>normalizeBookSource({...raw,ruleContent:{...rules,replaceRegex}}));
  await assert.rejects(legadoChapter(mock({body:'请收藏本站'}),{url},rules),/清理后为空/);
});

test('synced Legado rules keep the local source identity and imported chapter snapshot',async()=>{
  const local=await prepareLibrary({books:[],bookSources:[normalizeBookSource({url,id:'local'})]});
  const book=onlineBookFromCatalog({sourceUrl:url+'book',title:'示例',author:'远山',chapters:[{url:url+'one',title:'一',text:''}]},null,{content:{legado:raw.ruleContent}});
  book.bookSourceId=source.id;
  const remote=await prepareLibrary({books:[book],bookSources:[{...source,updatedAt:42}]});
  const merged=mergeLibrary(local,remote);
  assert.equal(merged.books[0].bookSourceId,'local');
  assert.deepEqual(merged.books[0].onlineSelectors.content.legado,raw.ruleContent);
  assert.deepEqual(merged.bookSources[0].legado,source.legado);
});
