import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readerClock,batteryDisplay} from '../web/reader-status.mjs';

test('mini clock uses device local time and pads hours and minutes',()=>{
  assert.equal(readerClock(new Date(2026,11,12,4,6)),'04:06');
  assert.equal(readerClock(new Date(2026,11,12,23,59)),'23:59');
});
test('battery display covers empty, full, charging and fractional levels',()=>{
  assert.deepEqual(batteryDisplay({level:.314,charging:true}),{percent:31,text:'31%',charging:true});
  assert.equal(batteryDisplay({level:0}).text,'0%');
  assert.equal(batteryDisplay({level:1}).text,'100%');
});
test('unavailable and invalid battery readings never invent a percentage',()=>{
  for(const level of [null,undefined,NaN,-1,101,'0.5'])assert.equal(batteryDisplay({level}).percent,null);
  assert.equal(batteryDisplay().text,'—');
});
