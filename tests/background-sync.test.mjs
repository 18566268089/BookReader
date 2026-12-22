import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackgroundSync} from '../web/background-sync.mjs';

function setup({enabled=true,android=true}={}){
  const events=[],policy=[],prefs={backgroundSync:enabled};
  const native={syncPolicy:mask=>policy.push(mask),syncNotifications:()=>true};
  const bg=createBackgroundSync({host:()=>android?native:null,hidden:()=>true,
    storage:{get:key=>prefs[key],set:(key,value)=>prefs[key]=value}});
  const task=name=>({stopBackground:()=>events.push(name+' stop'),backgroundTick:()=>events.push(name)});
  const signal=event=>bg.signal(event,task('cloud'),task('lan'));
  return {bg,events,policy,signal,prefs};
}
test('an Android manual transfer releases the service immediately on completion',async()=>{
  const {bg,policy,events,signal}=setup();
  await bg.init();
  bg.track('cloud',true,false);
  signal('tick');
  bg.track('cloud',false,false);
  bg.track('lan',true,false);
  bg.track('lan',false,false);
  assert.deepEqual(policy,[0,1,0,2,0]);
  assert.deepEqual(events,[]);
});
test('background ticks only target opted-in auto sync, notification stop blocks restart',async()=>{
  const {bg,policy,events,signal}=setup();
  await bg.init();
  bg.track('lan',false,true);
  signal('tick');
  bg.track('cloud',false,true);
  signal('tick');
  signal('stop');
  bg.track('lan',true,true);
  signal('tick');
  assert.equal(bg.allowed,false);
  assert.deepEqual(policy,[0,8,12,0]);
  assert.deepEqual(events,['lan','cloud','lan','cloud stop','lan stop']);
});
test('disabled background permission persists and browser tabs stay foreground-only',async()=>{
  const {bg,prefs,policy}=setup({enabled:false});
  await bg.init();
  bg.track('cloud',true,true);
  assert.equal(bg.allowed,false);
  await bg.actions['background-switch']({checked:true});
  assert.equal(bg.allowed,true);
  assert.equal(prefs.backgroundSync,true);
  await bg.actions['background-switch']({checked:false});
  assert.deepEqual(policy,[0,5,0]);
  const desktop=setup({android:false});
  await desktop.bg.init();
  desktop.bg.track('lan',true,true);
  assert.equal(desktop.bg.allowed,false);
  assert.equal(desktop.bg.html(),'');
});
