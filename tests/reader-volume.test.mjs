import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readerVolumeAction} from '../web/reader-gestures.mjs';
const reading={reading:true,immersive:true};
test('volume up turns back and volume down advances during immersive reading',()=>{
  assert.equal(readerVolumeAction({...reading,direction:-1}),'previous');
  assert.equal(readerVolumeAction({...reading,direction:1}),'next');
});
test('volume keys retain volume control outside immersive text reading',()=>{
  for(const change of [{reading:false},{immersive:false},{dialogOpen:true},{editing:true}])
    assert.equal(readerVolumeAction({...reading,...change,direction:1}),null);
});
test('other native key directions never turn a page',()=>{
  for(const direction of [0,2,null,undefined,'1'])assert.equal(readerVolumeAction({...reading,direction}),null);
});
