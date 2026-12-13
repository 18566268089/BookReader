import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {runtimeFiles,createBackendStatus} from '../scripts/backend-status.mjs';
import {readerState,stopReaderService} from '../scripts/restart-service.mjs';
import {checkBackend,backendIsCurrent} from '../web/backend-check.mjs';

const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
const current={app:'bookreader',protocol:1,projectId:'test-project',pid:12345,loadedBuild:'current',diskBuild:'current'};

test('backend status detects modified runtime code while loaded build stays fixed',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'bookreader-status-'));
  for(const file of runtimeFiles){const full=path.join(root,file);await fs.mkdir(path.dirname(full),{recursive:true});await fs.writeFile(full,'initial '+file);}
  const getStatus=await createBackendStatus(path.join(root,'web'));
  const first=await getStatus();assert.ok(backendIsCurrent(first));
  const identity=JSON.parse(await fs.readFile(path.join(root,'web','runtime-identity.json'),'utf8'));
  assert.equal(identity.projectId,first.projectId);
  await fs.appendFile(path.join(root,'scripts','address-policy.mjs'),'\nupdated policy');
  const changed=await getStatus();assert.equal(changed.loadedBuild,first.loadedBuild);assert.notEqual(changed.diskBuild,changed.loadedBuild);assert.equal(backendIsCurrent(changed),false);
  const fresh=await createBackendStatus(path.join(root,'web'));assert.ok(backendIsCurrent(await fresh()));
});

test('reader accepts current backend and explicitly rejects legacy or stale service',async()=>{
  assert.equal((await checkBackend(async()=>response(current))).loadedBuild,'current');
  for(const mock of [async()=>response({},404),async()=>response({...current,diskBuild:'new'}),async()=>new Response('<html>Not JSON</html>')]){
    await assert.rejects(()=>checkBackend(mock),error=>error.code==='ERR_BACKEND_OUTDATED'&&error.message.includes('Restart-BookReader-Mobile.cmd'));
  }
  await assert.rejects(()=>checkBackend(async()=>{throw new Error('offline');}),/无法连接/);
});

test('launcher identifies legacy service by exact project identity instead of mutable UI markup',async()=>{
  const legacy=await readerState(4173,async url=>url.endsWith('/api/status')?response({},404):response({app:'bookreader',projectId:'test-project'}));
  assert.equal(legacy.kind,'legacy');assert.equal(legacy.projectId,'test-project');
  assert.equal((await readerState(4173,async()=>response(current))).kind,'running');
  assert.equal((await readerState(4173,async()=>response({app:'other'}))).kind,'unknown');
});

const nodeOwner={pid:12345,name:'node.exe',commandLine:'"C:\\Program Files\\nodejs\\node.exe" scripts\\server.mjs --mobile --open'};
function stopMocks(overrides={}){
  const killed=[];
  return {killed,deps:{state:async()=>({kind:'running',...current}),owner:async()=>nodeOwner,kill:pid=>killed.push(pid),running:()=>false,wait:async()=>{},...overrides}};
}
test('restart stops only the confirmed reader listener from the same project',async()=>{
  const {killed,deps}=stopMocks();await stopReaderService({port:4173,projectId:'test-project'},deps);assert.deepEqual(killed,[12345]);
  const legacy=stopMocks({state:async()=>({kind:'legacy',app:'bookreader',projectId:'test-project'})});await stopReaderService({port:4173,projectId:'test-project'},legacy.deps);assert.deepEqual(legacy.killed,[12345]);
});

test('restart refuses unrelated projects, programs, scripts or changed port owners',async()=>{
  const cases=[
    {state:async()=>({kind:'unknown'})},
    {state:async()=>({kind:'running',...current,projectId:'another-project'})},
    {owner:async()=>({...nodeOwner,name:'python.exe'})},
    {owner:async()=>({...nodeOwner,commandLine:'node unrelated.mjs'})},
    {owner:async()=>({...nodeOwner,pid:process.pid})},
    {state:async()=>({kind:'running',...current,pid:5555})}
  ];
  let reads=0;cases.push({owner:async()=>({...nodeOwner,pid:++reads===1?12345:67890})});
  for(const overrides of cases){const {killed,deps}=stopMocks(overrides);await assert.rejects(()=>stopReaderService({port:4173,projectId:'test-project'},deps));assert.deepEqual(killed,[]);}
});
