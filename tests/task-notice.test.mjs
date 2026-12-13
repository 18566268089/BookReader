import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TaskNotice} from '../web/task-notice.mjs';

test('progress reads do not extend the four-second notice deadline',()=>{
  let now=0,scheduled=0,changes=0,callback;
  const notice=new TaskNotice({now:()=>now,schedule:(fn,delay)=>{scheduled++;callback=fn;assert.equal(delay,4000);return scheduled;},cancel:()=>{},onChange:()=>changes++});
  notice.show();assert.equal(notice.expanded,true);
  for(let i=0;i<30;i++){now+=100;assert.equal(notice.expanded,true);}
  assert.equal(scheduled,1);now=4001;assert.equal(notice.expanded,false);
  callback();assert.equal(changes,2);assert.equal(notice.expanded,false);
});

test('manual collapse cancels timeout and an explicit new run can show the notice again',()=>{
  let now=100,sequence=0;const callbacks=new Map(),cancelled=[];
  const notice=new TaskNotice({now:()=>now,schedule:fn=>{callbacks.set(++sequence,fn);return sequence;},cancel:id=>{cancelled.push(id);callbacks.delete(id);}});
  notice.show();notice.hide();assert.equal(notice.expanded,false);assert.deepEqual(cancelled,[1]);
  now=5000;notice.show();assert.equal(notice.expanded,true);assert.equal(callbacks.size,1);
  now=6000;notice.show();assert.deepEqual(cancelled,[1,2]);assert.equal(callbacks.size,1);
  now=10001;assert.equal(notice.expanded,false);
});

test('default timers preserve the browser global receiver during restored-task startup',()=>{
  const originalSchedule=globalThis.setTimeout,originalCancel=globalThis.clearTimeout;
  const cancelled=[];let scheduled=0;
  try{
    // Window timer methods reject an arbitrary object receiver. Node's native
    // timers do not, so emulate this browser contract explicitly.
    globalThis.setTimeout=function(_callback,delay){if(this!==globalThis)throw new TypeError('Illegal invocation');assert.equal(delay,4000);return ++scheduled;};
    globalThis.clearTimeout=function(id){if(this!==globalThis)throw new TypeError('Illegal invocation');cancelled.push(id);};
    const notice=new TaskNotice();
    notice.show();assert.equal(notice.expanded,true);
    notice.show();notice.hide();assert.deepEqual(cancelled,[1,2]);assert.equal(notice.expanded,false);
  }finally{globalThis.setTimeout=originalSchedule;globalThis.clearTimeout=originalCancel;}
});
