import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mergeDownloadedBook,downloadSummary} from '../web/download-library.mjs';
import {runDownloadQueue} from '../web/download-queue.mjs';

const chapters=[1,2,3,4].map(n=>({title:'第'+n+'章',url:'https://example.com/'+n}));
const catalog={title:'测试小说',author:'作者',chapters};
const full=n=>({...chapters[n-1],text:'正文'+n});
function book(){return {id:'book',title:'测试小说',author:'作者',chapters:[full(2)],position:{chapter:0,ratio:.6},bookmarks:[{id:'mark',chapter:0,ratio:.4}],notes:[{id:'note',chapter:0,ratio:.5,text:'正在读第二章'}],favorite:true,lastReadAt:123};}

test('new chapters preserve current chapter, ratio, bookmark and note locations',()=>{
  const original=book();
  const merged=mergeDownloadedBook(original,catalog,[full(3),full(1)]);
  assert.deepEqual(merged.chapters.map(c=>c.url),chapters.slice(0,3).map(c=>c.url));
  assert.equal(merged.chapters[merged.position.chapter].url,chapters[1].url);assert.equal(merged.position.ratio,.6);
  assert.equal(merged.bookmarks[0].chapter,1);assert.equal(merged.bookmarks[0].ratio,.4);assert.equal(merged.notes[0].chapter,1);
  assert.equal(merged.favorite,true);assert.equal(merged.lastReadAt,123);
  assert.equal(original.position.chapter,0);assert.equal(original.chapters.length,1);
});

test('merging retries deduplicates chapters and keeps previously cached content',()=>{
  const original=book();original.chapters.push({...full(4),url:'https://example.com/retired'});
  const merged=mergeDownloadedBook(original,catalog,[full(2),full(2),full(1)]);
  assert.equal(merged.chapters.length,3);assert.equal(merged.chapters.at(-1).url,'https://example.com/retired');
  assert.equal(merged.notes[0].text,'正在读第二章');
});

test('task progress counts unique chapters within selected range',()=>{
  const summary=downloadSummary({catalog,range:{start:2,end:3},completed:[full(1),full(2),full(2)],failed:[{url:chapters[2].url}]});
  assert.deepEqual(summary,{total:2,completed:1,failed:1,percent:50});
});

test('reading can continue while next chapter fetch is pending; updates keep current position',async()=>{
  let release;const nextReady=new Promise(resolve=>release=resolve);let state=book(),requested=false;
  const task=runDownloadQueue({chapters:chapters.slice(1,3),completed:state.chapters,delay:async()=>{},
    fetchChapter:async c=>{requested=true;await nextReady;return {...c,text:'第三章正文'};},
    onChapter:chapter=>{state=mergeDownloadedBook(state,catalog,[chapter]);}
  });
  // The task yields during network IO; reader state remains available and writable.
  await new Promise(resolve=>setImmediate(resolve));assert.equal(requested,true);
  assert.equal(state.chapters[state.position.chapter].text,'正文2');state.position.ratio=.85;state.notes.push({id:'during',chapter:0,text:'下载时写的笔记'});
  release();await task;
  assert.equal(state.chapters.length,2);assert.equal(state.position.ratio,.85);assert.equal(state.chapters[state.position.chapter].url,chapters[1].url);assert.equal(state.notes.length,2);
});

test('pause finishes the current chapter and leaves later requests for resume',async()=>{
  const saved=[],requested=[];let stop=false;
  const result=await runDownloadQueue({chapters,fetchChapter:async c=>{requested.push(c.url);return {...c,text:'正文'};},shouldStop:()=>stop,delay:async()=>{},onChapter:c=>{saved.push(c);stop=true;}});
  assert.equal(result.stopped,true);assert.equal(saved.length,1);assert.equal(requested.length,1);
  await runDownloadQueue({chapters,completed:saved,fetchChapter:async c=>{requested.push(c.url);return {...c,text:'正文'};},delay:async()=>{},onChapter:c=>saved.push(c)});
  assert.deepEqual(requested,chapters.map(c=>c.url));assert.equal(saved.length,4);
});

test('transient errors retry, structural errors do not; three failures pause queue',async()=>{
  let attempts=0;const retries=[],saved=[];
  await runDownloadQueue({chapters:chapters.slice(0,1),delay:async()=>{},fetchChapter:async c=>{if(++attempts<3)throw new Error('temporary');return {...c,text:'ok'};},onRetry:(_e,_c,n)=>retries.push(n),onChapter:c=>saved.push(c)});
  assert.deepEqual(retries,[1,2]);assert.equal(saved.length,1);
  attempts=0;const failures=[];
  const result=await runDownloadQueue({chapters,delay:async()=>{},fetchChapter:async()=>{attempts++;throw Object.assign(new Error('layout'),{retryable:false});},onFailure:(_e,c)=>failures.push(c)});
  assert.equal(attempts,3);assert.equal(failures.length,3);assert.equal(result.stopped,true);assert.match(result.pauseReason,/连续 3 章/);
});
