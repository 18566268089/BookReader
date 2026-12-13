import {test} from 'node:test';
import assert from 'node:assert/strict';
test('fullscreen uses native Android bridge and tracks exit without invoking browser fullscreen',async()=>{
  const previousWindow=globalThis.window,previousDocument=globalThis.document;
  const fake=new EventTarget();const calls=[];let browserCalls=0;
  globalThis.window=fake;globalThis.document={fullscreenElement:null,documentElement:{requestFullscreen:async()=>{browserCalls++;globalThis.document.fullscreenElement={};}},exitFullscreen:async()=>{browserCalls++;globalThis.document.fullscreenElement=null;}};
  try{
    fake.BookReaderNative={setFullscreen(id,enabled){calls.push(enabled);queueMicrotask(()=>fake.bookReaderNativeResult(id,{fullscreen:enabled}));}};
    const api=await import('../web/platform.mjs');
    fake.BookReaderNative.getReaderStatus=id=>queueMicrotask(()=>fake.bookReaderNativeResult(id,{level:.31,charging:false,safeTop:24,safeBottom:16}));
    assert.deepEqual(await api.getReaderStatus(),{level:.31,charging:false,safeTop:24,safeBottom:16});
    await api.setFullscreen(true);assert.equal(api.isFullscreen(),true);assert.equal(browserCalls,0);
    fake.bookReaderFullscreenChanged(false);assert.equal(api.isFullscreen(),false);
    await api.setFullscreen(false);assert.deepEqual(calls,[true,false]);
    fake.BookReaderNative={};await assert.rejects(()=>api.setFullscreen(true),/更新 APK/);
    delete fake.BookReaderNative;
    await api.setFullscreen(true);assert.equal(api.isFullscreen(),true);await api.setFullscreen(false);assert.equal(api.isFullscreen(),false);assert.equal(browserCalls,2);
  }finally{if(previousWindow===undefined)delete globalThis.window;else globalThis.window=previousWindow;if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;}
});
