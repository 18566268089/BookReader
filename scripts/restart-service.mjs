import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);

export async function readerState(port,fetchImpl=fetch){
  const origin=`http://127.0.0.1:${port}`;
  async function json(path){
    const response=await fetchImpl(origin+path,{signal:AbortSignal.timeout(2500),redirect:'error',cache:'no-store'});
    if(!response.ok)return null;
    return response.json();
  }
  try{
    const status=await json('/api/status');
    if(status?.app==='bookreader'&&status.protocol===1&&typeof status.projectId==='string')return {kind:'running',...status};
    const identity=await json('/runtime-identity.json');
    if(identity?.app==='bookreader'&&typeof identity.projectId==='string')return {kind:'legacy',...identity};
  }catch{}
  return {kind:'unknown'};
}

export async function listenerProcess(port){
  if(process.platform!=='win32')throw new Error('自动重启当前仅支持 Windows，请关闭原服务终端后重试');
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('端口无效');
  const script=`$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new(); $owners=@(Get-NetTCPConnection -LocalPort ${port} -State Listen | Where-Object { $_.LocalAddress -eq '127.0.0.1' -or $_.LocalAddress -eq '0.0.0.0' } | Select-Object -ExpandProperty OwningProcess -Unique); if ($owners.Count -ne 1) { throw 'Cannot uniquely identify the reader listener' }; $readerOwner=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$owners[0]); @{pid=[int]$readerOwner.ProcessId;name=$readerOwner.Name;commandLine=$readerOwner.CommandLine} | ConvertTo-Json -Compress`;
  const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:10000});
  return JSON.parse(stdout.replace(/^\uFEFF/,'').trim());
}

const processRunning=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function stopReaderService({port,projectId},{state=readerState,owner=listenerProcess,kill=pid=>process.kill(pid),running=processRunning,wait=sleep}={}){
  const service=await state(port);
  if(!['running','legacy'].includes(service.kind)||service.projectId!==projectId)throw new Error('该端口不是当前项目的阅读器，未停止任何进程');
  const processInfo=await owner(port);
  if(!Number.isInteger(processInfo.pid)||processInfo.pid<=0||processInfo.pid===process.pid||!/^node(?:\.exe)?$/i.test(processInfo.name)||!/(?:^|[\\/\s"])scripts[\\/]server\.mjs(?=["\s]|$)/i.test(processInfo.commandLine||''))throw new Error('无法确认后台是阅读器服务，未停止任何进程');
  if(service.kind==='running'&&service.pid!==processInfo.pid)throw new Error('后台进程已变化，请重新启动');
  const confirmed=await owner(port);
  if(confirmed.pid!==processInfo.pid||confirmed.commandLine!==processInfo.commandLine)throw new Error('端口占用已变化，请重新启动');
  kill(processInfo.pid);
  for(let i=0;i<40;i++){if(!running(processInfo.pid))return;await wait(100);}
  throw new Error('原服务仍未退出，请关闭原服务终端后重试');
}
