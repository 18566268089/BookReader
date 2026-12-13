import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createChapterPrefetcher} from '../web/chapter-prefetch.mjs';
import {createOnlineChapterLoader} from '../web/online-reader.mjs';
function book(){return {id:'online',online:true,position:{chapter:0,ratio:.3},bookmarks:[{chapter:0}],chapters:Array.from({length:8},(_,i)=>({title:`第${i}章`,url:`https://example.org/${i}`,text:i===0?'当前正文':''}))};}
const immediate=async()=>{};
function fixture(options={}){
  const calls=[],saved=[];
  const prefetch=createChapterPrefetcher({wait:immediate,
    load:async(b,i)=>{calls.push(i);b.chapters[i].text='缓存正文';},
    persist:async b=>saved.push(b.id),...options});
  return {prefetch,calls,saved};
}
test('prefetch loads exactly the next three chapters serially and leaves reading progress untouched',async()=>{
  const b=book(),{prefetch,calls,saved}=fixture();
  prefetch.schedule(b,0);await prefetch.idle();
  assert.deepEqual(calls,[1,2,3]);assert.equal(saved.length,3);
  assert.deepEqual(b.position,{chapter:0,ratio:.3});assert.deepEqual(b.bookmarks,[{chapter:0}]);assert.equal(b.chapters[4].text,'');
});
test('cached chapters count toward the three-chapter window and are never fetched again',async()=>{
  const b=book();b.chapters[2].text='离线正文';const {prefetch,calls}=fixture();
  prefetch.schedule(b,0);await prefetch.idle();prefetch.schedule(b,0);await prefetch.idle();
  assert.deepEqual(calls,[1,3]);
});
test('near the book end, only remaining chapters are cached; local books are ignored',async()=>{
  const b=book();b.chapters[6].text='当前正文';const {prefetch,calls}=fixture();
  prefetch.schedule(b,6);await prefetch.idle();assert.deepEqual(calls,[7]);
  prefetch.schedule({...book(),online:false},0);await prefetch.idle();assert.deepEqual(calls,[7]);
});
test('jumping chapters replaces the queued window after the current request finishes',async()=>{
  const b=book();let release,started;
  const gate=new Promise(r=>release=r),begin=new Promise(r=>started=r),calls=[];
  const {prefetch}=fixture({load:async(b,i)=>{calls.push(i);if(i===1){started();await gate;}b.chapters[i].text='缓存正文';}});
  prefetch.schedule(b,0);await begin;
  b.chapters[4].text='新当前章节';b.position.chapter=4;prefetch.schedule(b,4);release();await prefetch.idle();
  assert.deepEqual(calls,[1,5,6,7]);
});
test('leaving reading allows the in-flight chapter to save but starts no more requests',async()=>{
  const b=book();let release,started;
  const gate=new Promise(r=>release=r),begin=new Promise(r=>started=r),calls=[];
  const {prefetch,saved}=fixture({load:async(b,i)=>{calls.push(i);started();await gate;b.chapters[i].text='缓存正文';}});
  prefetch.schedule(b,0);await begin;prefetch.stop();release();await prefetch.idle();
  assert.deepEqual(calls,[1]);assert.equal(saved.length,1);
});
test('foreground opening the prefetching chapter shares one request',async()=>{
  const b=book();let release,started,calls=0;
  const gate=new Promise(r=>release=r),begin=new Promise(r=>started=r);
  const load=createOnlineChapterLoader(async c=>{calls++;started();await gate;return {...c,text:'共享缓存'};});
  const {prefetch}=fixture({load});prefetch.schedule(b,0);await begin;
  prefetch.stop();const foreground=load(b,1);release();await foreground;await prefetch.idle();
  assert.equal(calls,1);assert.equal(b.chapters[1].text,'共享缓存');
});
test('cache errors do not reject the reading flow and can recover on a later schedule',async()=>{
  const b=book();let fails=true,errors=0;
  const {prefetch}=fixture({load:async(b,i)=>{if(fails)throw new Error('offline');b.chapters[i].text='恢复缓存';},onError:()=>errors++});
  prefetch.schedule(b,0);await prefetch.idle();assert.equal(errors,1);assert.equal(b.chapters[1].text,'');
  fails=false;prefetch.schedule(b,0);await prefetch.idle();assert.ok(b.chapters.slice(1,4).every(c=>c.text));
});
test('background or download gates prevent new work until reading resumes',async()=>{
  const b=book();let visible=false;const {prefetch,calls}=fixture({shouldRun:()=>visible});
  prefetch.schedule(b,0);await prefetch.idle();assert.deepEqual(calls,[]);
  visible=true;prefetch.schedule(b,0);await prefetch.idle();assert.deepEqual(calls,[1,2,3]);
});
