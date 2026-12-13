import test from 'node:test';
import assert from 'node:assert/strict';
import {mosaic} from './nz-aerial.mjs';

const otaki={lat:-40.76,lon:175.15};
test('Local NZ views choose a progressively finer aerial mosaic',()=>{
  const levels=[53,10,2,.4].map(km=>mosaic(otaki,km,'hybrid'));
  assert.deepEqual(levels.map(p=>p.z),[10,12,14,16]);
  assert.equal(levels[2].x,16160);
  assert.equal(levels[2].y,10224);
});
test('Regional views, Europe and explicit other terrain styles skip aerial requests',()=>{
  assert.equal(mosaic(otaki,100,'hybrid'),null);
  assert.equal(mosaic({lat:46,lon:7},2,'hybrid'),null);
  for(const mode of ['cover','relief'])assert.equal(mosaic(otaki,2,mode),null);
});
