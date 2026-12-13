import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ReaderPagination,pageCountForExtent,pageIndexForRatio} from '../web/reader-pagination.mjs';

test('column page counts tolerate pixel rounding without a phantom last page',()=>{
  assert.equal(pageCountForExtent(346,390,44),1);
  assert.equal(pageCountForExtent(736,390,44),2);
  assert.equal(pageCountForExtent(1127,390,44),3);
  assert.equal(pageCountForExtent(0,0,0),1);
});

function animatedFixture(run,{reduced=false}={}){
  const originalStyle=globalThis.getComputedStyle,originalMedia=globalThis.matchMedia;
  const effects=[];
  const content={scrollWidth:1126,style:{},animate(frames,options){const effect={frames,options,cancelled:false,cancel(){this.cancelled=true;}};effects.push(effect);return effect;}};
  globalThis.getComputedStyle=()=>({columnGap:'44px',transform:content.visualTransform||content.style.transform});
  globalThis.matchMedia=()=>({matches:reduced});
  const viewport={clientWidth:390,clientHeight:700,scrollHeight:700,scrollTop:0,scrollLeft:0,
    querySelector:()=>content,closest:()=>({dataset:{mode:'page'}})};
  try{const pages=new ReaderPagination(viewport);pages.layout(0);run({pages,content,effects});}
  finally{
    if(originalStyle===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=originalStyle;
    if(originalMedia===undefined)delete globalThis.matchMedia;else globalThis.matchMedia=originalMedia;
  }
}
test('page slides retarget from the visible frame and reflow cancels the effect',()=>{
  animatedFixture(({pages,content,effects})=>{
    pages.turn(1);
    assert.deepEqual(effects[0].frames,[{transform:'translateX(0px)'},{transform:'translateX(-390px)'}]);
    assert.equal(effects[0].options.duration,240);
    content.visualTransform='matrix(1, 0, 0, 1, -120, 0)';
    pages.turn(1);
    assert.equal(effects[0].cancelled,true);
    assert.equal(effects[1].frames[0].transform,content.visualTransform);
    pages.layout(.5);assert.equal(effects[1].cancelled,true);
    assert.equal(content.style.transform,'translateX(-390px)');
  });
});
test('chapter entry slides follow navigation direction without moving the viewport',()=>{
  animatedFixture(({pages,effects,content})=>{
    pages.animateEntry(1);assert.equal(effects[0].frames[0].transform,'translateX(390px)');
    pages.layout(1);pages.animateEntry(-1);
    assert.equal(effects[1].frames[0].transform,'translateX(-1170px)');
    assert.equal(content.style.transform,'translateX(-780px)');
    effects[1].onfinish();assert.equal(pages.animation,null);
  });
});
test('reduced motion skips page animations while still turning and restoring pages',()=>{
  animatedFixture(({pages,effects,content})=>{
    pages.turn(1);pages.animateEntry(1);
    assert.equal(effects.length,0);assert.equal(content.style.transform,'translateX(-390px)');
  },{reduced:true});
});
test('saved progress maps to bounded pages including the last page',()=>{
  assert.equal(pageIndexForRatio(0,5),0);
  assert.equal(pageIndexForRatio(.5,5),2);
  assert.equal(pageIndexForRatio(1,5),4);
  assert.equal(pageIndexForRatio(2,5),4);
  assert.equal(pageIndexForRatio(NaN,5),0);
});
test('whole pages advance exactly one column and reverse to the original position',()=>{
  const original=globalThis.getComputedStyle;
  globalThis.getComputedStyle=()=>({columnGap:'44px'});
  try{
    const content={scrollWidth:1126,style:{}},reader={dataset:{mode:'page'}};
    const viewport={clientWidth:390,clientHeight:700,scrollHeight:700,scrollTop:90,scrollLeft:0,
      querySelector:()=>content,closest:()=>reader};
    const pages=new ReaderPagination(viewport);pages.layout(0);
    assert.equal(pages.count,3);assert.equal(viewport.scrollTop,0);
    assert.equal(pages.turn(-1),false);
    assert.equal(pages.turn(1),true);assert.equal(content.style.transform,'translateX(-390px)');
    assert.equal(pages.ratio,.5);
    assert.equal(pages.turn(1),true);assert.equal(content.style.transform,'translateX(-780px)');
    assert.equal(pages.turn(1),false);assert.equal(pages.ratio,1);
    pages.turn(-1);pages.turn(-1);assert.equal(content.style.transform,'translateX(0px)');
    pages.layout(1);assert.equal(pages.index,2);
    reader.dataset.mode='scroll';viewport.scrollHeight=2100;pages.layout(.5);
    assert.equal(content.style.transform,'');assert.equal(viewport.scrollTop,700);
    assert.equal(pages.ratio,.5);
  }finally{if(original===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=original;}
});
