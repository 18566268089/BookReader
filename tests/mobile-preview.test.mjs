import {test} from 'node:test';
import assert from 'node:assert/strict';
import {launchOptions} from '../scripts/launch.mjs';
import {DEVICE_SIZES,previewSize,previewScale} from '../web/mobile-preview.mjs';

test('desktop and mobile launches share origin but open separate pages',()=>{
  const desktop=launchOptions({port:4173}),mobile=launchOptions({port:4173,mobile:true});
  assert.equal(new URL(desktop.url).origin,new URL(mobile.url).origin);
  assert.equal(new URL(mobile.url).pathname,'/mobile-preview.html');
  assert.ok(mobile.args.includes('--app='+mobile.url));
  assert.equal(new URL(launchOptions({port:5100,mobile:true}).url).port,'5100');
});

test('phone viewport stays fixed while preview scales to available window',()=>{
  for(const preset of Object.keys(DEVICE_SIZES))for(const rotated of [false,true])for(const [aw,ah] of [[520,800],[1280,900],[320,420]]){
    const [width,height]=previewSize(preset,rotated),scale=previewScale(width,height,aw,ah);
    assert.ok(scale>0&&scale<=1);
    assert.ok((width+24)*scale<=aw-40+0.001);
    assert.ok((height+24)*scale<=ah-40+0.001);
    const normal=previewSize(preset);assert.equal(width,normal[rotated?1:0]);assert.equal(height,normal[rotated?0:1]);
  }
  assert.deepEqual(previewSize('unknown'),[390,844]);
});
