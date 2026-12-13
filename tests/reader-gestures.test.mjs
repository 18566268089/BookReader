import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readerTapAction,readerSwipeAction} from '../web/reader-gestures.mjs';
const tap={x:195,y:400,width:390,height:800};
test('center tap toggles immersive mode in both reading modes',()=>{
  assert.equal(readerTapAction({...tap,mode:'scroll'}),'fullscreen');
  assert.equal(readerTapAction({...tap,mode:'page'}),'fullscreen');
});
test('side taps retain page turning and do not toggle immersion in scroll mode',()=>{
  assert.equal(readerTapAction({...tap,x:20,mode:'page'}),'previous');
  assert.equal(readerTapAction({...tap,x:380,mode:'page'}),'next');
  assert.equal(readerTapAction({...tap,x:20,mode:'scroll'}),null);
  assert.equal(readerTapAction({...tap,y:5}),null);
});
test('scrolling, text selection and control clicks never toggle toolbars',()=>{
  for(const flag of ['dragged','selection','interactive'])assert.equal(readerTapAction({...tap,[flag]:true}),null);
  assert.equal(readerTapAction({...tap,width:0}),null);
});

const swipe={dx:-120,dy:8,duration:250,width:390,mode:'page'};
test('horizontal page swipes advance left and return right',()=>{
  assert.equal(readerSwipeAction(swipe),'next');
  assert.equal(readerSwipeAction({...swipe,dx:120}),'previous');
});
test('vertical, diagonal, tiny and long gestures do not turn pages',()=>{
  for(const change of [{dy:130},{dy:90},{dx:20},{duration:801},{width:0}])
    assert.equal(readerSwipeAction({...swipe,...change}),null);
});
test('swiping respects scroll mode, selection, controls and cancellation',()=>{
  for(const change of [{mode:'scroll'},{selection:true},{interactive:true},{cancelled:true}])
    assert.equal(readerSwipeAction({...swipe,...change}),null);
});
test('a completed swipe cannot also trigger a center tap or side tap',()=>{
  assert.equal(readerSwipeAction(swipe),'next');
  assert.equal(readerTapAction({...tap,mode:'page',dragged:true}),null);
  assert.equal(readerTapAction({...tap,x:380,mode:'page',dragged:true}),null);
});
