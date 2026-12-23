import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {version,windowsExeName} from '../web/release.mjs';

const id=randomUUID(),folder=path.join(os.tmpdir(),'shiye-test-'+id);
const report=path.join(folder,'smoke.json');
const root=path.resolve(process.env.BOOKREADER_WINDOWS_DIST||'dist/windows');
const installed=process.env.BOOKREADER_INSTALLED_EXE||path.join(root,'win-unpacked','BookReader.exe');
for(const [kind,exe] of [['setup',installed],['portable',path.join(root,windowsExeName('portable'))]]){
  if(fs.existsSync(report))fs.unlinkSync(report);
  const proc=spawnSync(exe,[],{windowsHide:true,timeout:150000,encoding:'utf8',
    env:{...process.env,BOOKREADER_SMOKE_ID:id}});
  const result=fs.existsSync(report)?JSON.parse(fs.readFileSync(report)):null;
  console.log(kind,proc.status,result);
  if(proc.status!==0||result?.kind!==kind||result.version!==version||result.previous!==(kind==='portable'))
    throw Error(proc.error?.message||proc.stderr||'EXE 启动或跨版本数据验证失败');
}
