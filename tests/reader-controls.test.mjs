import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyReaderControls} from '../web/reader-controls.mjs';

function fixture(){
  const classes=new Set(),panel=()=>({inert:false,attributes:{},setAttribute(k,v){this.attributes[k]=v;}});
  const panels=[panel(),panel()],miniPanels=[panel(),panel()],button=panel();
  const reader={classList:{toggle(k,v){v?classes.add(k):classes.delete(k);}},
    querySelectorAll(selector){if(selector==='.reader-mini-head,.reader-mini-foot')return miniPanels;assert.equal(selector,'.reader-head,.reader-foot');return panels;},
    querySelector(selector){assert.equal(selector,'[data-action="fullscreen"]');return button;}};
  return {reader,classes,panels,miniPanels,button};
}

test('immersive toolbars are hidden from both keyboard and accessibility navigation',()=>{
  const {reader,classes,panels,button}=fixture();
  applyReaderControls(reader,false);
  assert.ok(classes.has('reading-immersive'));
  for(const panel of panels){assert.equal(panel.inert,true);assert.equal(panel.attributes['aria-hidden'],'true');}
  assert.equal(button.attributes['aria-pressed'],'true');
});
test('mini bars remain accessible only while expanded toolbars are closed',()=>{
  const {reader,miniPanels}=fixture();
  applyReaderControls(reader,false);
  for(const panel of miniPanels){assert.equal(panel.inert,false);assert.equal(panel.attributes['aria-hidden'],'false');}
  applyReaderControls(reader,true);
  for(const panel of miniPanels){assert.equal(panel.inert,true);assert.equal(panel.attributes['aria-hidden'],'true');}
});
test('repeated overlay toggles restore controls without accessing the text viewport',()=>{
  const {reader,classes,panels,button}=fixture();
  // Unexpected viewport queries fail in the fixture, including any old scroll correction.
  for(let i=0;i<3;i++){applyReaderControls(reader,false);applyReaderControls(reader,true);}
  assert.equal(classes.has('reading-immersive'),false);
  for(const panel of panels){assert.equal(panel.inert,false);assert.equal(panel.attributes['aria-hidden'],'false');}
  assert.equal(button.attributes['aria-pressed'],'false');
});
