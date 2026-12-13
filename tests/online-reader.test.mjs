import {test} from 'node:test';
import assert from 'node:assert/strict';
import {onlineBookFromCatalog,createOnlineChapterLoader,cachedBookForExport} from '../web/online-reader.mjs';
import {bookProgress} from '../web/core.mjs';
import {mergeDownloadedBook} from '../web/download-library.mjs';
const catalog={title:'在线小说',author:'作者',sourceUrl:'https://example.org/book/',chapters:[1,2,3].map(n=>({title:`第${n}章`,url:`https://example.org/book/${n}`}))};

test('online catalog creates a readable directory without downloading any body',()=>{
  const book=onlineBookFromCatalog(catalog,null,{content:'#content'});
  assert.equal(book.online,true);assert.equal(book.chapters.length,3);
  assert.ok(book.chapters.every(c=>c.text===''));
  assert.equal(book.onlineSelectors.content,'#content');
  assert.deepEqual(book.position,{chapter:0,ratio:0});
});
test('online reading loads only the requested chapter, reuses it offline and preserves progress',async()=>{
  const book=onlineBookFromCatalog(catalog);const calls=[];
  book.position={chapter:1,ratio:.4};
  const load=createOnlineChapterLoader(async c=>{calls.push(c.url);return {...c,text:'章节正文'};});
  await load(book,1);await load(book,1);
  assert.deepEqual(calls,[catalog.chapters[1].url]);
  assert.equal(book.chapters[0].text,'');assert.equal(book.chapters[2].text,'');
  assert.deepEqual(book.position,{chapter:1,ratio:.4});
});
test('concurrent requests share one fetch and failed chapters can retry',async()=>{
  const book=onlineBookFromCatalog(catalog);let calls=0,release;
  const gate=new Promise(resolve=>release=resolve);
  const load=createOnlineChapterLoader(async c=>{calls++;await gate;if(calls===1)throw new Error('network offline');return {...c,text:'已恢复'};});
  const one=load(book,0),two=load(book,0);release();
  const results=await Promise.allSettled([one,two]);
  assert.ok(results.every(r=>r.status==='rejected'));assert.equal(calls,1);
  await load(book,0);assert.equal(calls,2);assert.equal(book.chapters[0].text,'已恢复');
});
test('converting a downloaded book preserves cached content and remaps marks by URL',()=>{
  const existing={...onlineBookFromCatalog(catalog),online:false,chapters:[{...catalog.chapters[1],text:'离线正文'}],position:{chapter:0,ratio:.6},bookmarks:[{chapter:0,ratio:.2}],notes:[{chapter:0,text:'笔记'}]};
  const online=onlineBookFromCatalog(catalog,existing);
  assert.equal(online.id,existing.id);assert.equal(online.chapters[1].text,'离线正文');
  assert.deepEqual(online.position,{chapter:1,ratio:.6});
  assert.equal(online.bookmarks[0].chapter,1);assert.equal(online.notes[0].chapter,1);
});
test('offline download merges into online directory without dropping unloaded chapters',()=>{
  const book=onlineBookFromCatalog(catalog);book.position={chapter:2,ratio:.3};
  const updated=mergeDownloadedBook(book,catalog,[{...catalog.chapters[0],text:'后台下载正文'}]);
  assert.equal(updated.online,true);assert.equal(updated.chapters.length,3);
  assert.equal(updated.chapters[0].text,'后台下载正文');assert.equal(updated.chapters[2].text,'');
  assert.deepEqual(updated.position,book.position);
});
test('online exports include loaded chapters only and reject empty exports',()=>{
  const book=onlineBookFromCatalog(catalog);
  assert.throws(()=>cachedBookForExport(book));
  book.chapters[1].text='已加载正文';
  assert.deepEqual(cachedBookForExport(book).chapters,[book.chapters[1]]);
  assert.equal(book.chapters.length,3);
});
test('online progress remains stable as more chapters load',()=>{
  const book=onlineBookFromCatalog(catalog);book.position={chapter:1,ratio:.5};
  assert.equal(bookProgress(book),50);
  book.chapters[0].text='长篇正文'.repeat(1000);
  assert.equal(bookProgress(book),50);
});
test('invalid or empty chapter responses never poison the cache',async()=>{
  const book=onlineBookFromCatalog(catalog);
  const load=createOnlineChapterLoader(async c=>({...c,text:''}));
  await assert.rejects(()=>load(book,0));
  assert.equal(book.chapters[0].text,'');
  await assert.rejects(()=>load(book,99));
});
