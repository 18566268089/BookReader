import {createHash,verify,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {releaseInfo,version,windowsExeName} from '../web/release.mjs';

export async function downloadUpdate(release,kind,publicKey,fetcher=fetch){
  const next=releaseInfo(release,version,kind);
  if(!next)throw Error('未发现更新');
  async function read(url,max){
    const r=await fetcher(url,{signal:AbortSignal.timeout(240000)});
    if(!r.ok)throw Error('下载更新失败，HTTP '+r.status);
    const chunks=[];let size=0;
    for await(const chunk of r.body){
      size+=chunk.length;
      if(size>max)throw Error('更新文件过大');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  const data=await read(next.url,next.size);
  if(data.length!==next.size||createHash('sha256').update(data).digest('hex')!==next.sha256)throw Error('更新包摘要校验失败');
  const signature=await read(next.url+'.sig',8192);
  if(!verify('sha256',data,publicKey,signature))throw Error('Windows 更新签名校验失败');
  return {data,next};
}

// Wait for the portable NSIS launcher to release its EXE. Keep the original on failure.
// All file paths are supplied as data, never interpolated into PowerShell syntax.
const replacePortable=String.raw`
$ErrorActionPreference='Stop'
$src=$env:SHIYE_NEW
$dst=$env:SHIYE_OLD
$ready=$false
for($i=0;$i -lt 120;$i++){
  try{
    $handle=[IO.File]::Open($dst,'Open','ReadWrite','None')
    $handle.Dispose()
    $ready=$true
    break
  }catch{Start-Sleep -Milliseconds 500}
}
try{
  if(!$ready){throw 'Still in use'}
  if((Get-FileHash -LiteralPath $src).Hash -ne $env:SHIYE_HASH){throw 'Hash mismatch'}
  [IO.File]::Replace($src,$dst,$src+'.previous')
  Start-Process -FilePath $dst
  Remove-Item -LiteralPath ($src+'.previous') -ErrorAction SilentlyContinue
}catch{
  if([IO.File]::Exists($src+'.previous')){[IO.File]::Replace($src+'.previous',$dst,$src)}
  Add-Type -AssemblyName System.Windows.Forms
  [void][Windows.Forms.MessageBox]::Show('更新未完成，请重新打开原程序或从 GitHub Releases 下载新版。','拾页')
}
`;
export async function startUpdate({release,kind,portablePath,userData,confirm}){
  const key=await fs.readFile(new URL('./release-public.pub',import.meta.url));
  const {next,data}=await downloadUpdate(release,kind,key);
  if(!await confirm(next.version))throw Error('已取消更新');
  const portable=kind==='portable';
  const folder=portable?path.dirname(portablePath):path.join(userData,'updates');
  if(!portable)await fs.mkdir(folder,{recursive:true});
  const filename=portable?'.BookReader-'+randomUUID()+'.exe':windowsExeName(kind,next.version);
  const file=path.join(folder,filename);
  try{await fs.writeFile(file,data,{flag:portable?'wx':'w'});}
  catch{throw Error('无法写入更新，请将拾页放在可写目录或手动下载新版');}
  const env={...process.env};
  for(const name of ['PORTABLE_EXECUTABLE_FILE','PORTABLE_EXECUTABLE_DIR','PORTABLE_EXECUTABLE_APP_FILENAME'])delete env[name];
  const options={detached:true,stdio:'ignore',windowsHide:true,cwd:folder,env};
  let child;
  if(portable){
    Object.assign(env,{SHIYE_OLD:portablePath,SHIYE_NEW:file,SHIYE_HASH:next.sha256});
    child=spawn(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',replacePortable],options);
  }else child=spawn(file,[],{...options,windowsHide:false});
  await once(child,'spawn');
  child.unref();
}
