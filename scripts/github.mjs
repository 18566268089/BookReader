import {portable,installWindows} from './windows-update.mjs';
import {spawn} from 'node:child_process';
import {releaseRepo} from '../web/release.mjs';

function vault(op,value){
  if(process.platform!=='win32')throw Error('此平台不支持 Windows 凭据保护，请使用本次会话模式');
  if(typeof value!=='string'||value.length>32768)throw Error('凭据格式无效');
  const method=op==='seal'?'Protect':'Unprotect';
  const script=`$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())
$entropy=[Text.Encoding]::UTF8.GetBytes('BookReader-v1')
$result=[Security.Cryptography.ProtectedData]::${method}($data,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Write([Convert]::ToBase64String($result))`;
  return new Promise((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:15000});
    let output='';child.stdout.on('data',c=>output+=c);child.stderr.resume();
    child.on('error',reject);child.stdin.on('error',reject);
    child.on('close',code=>code===0?resolve({value:op==='seal'?output:Buffer.from(output,'base64').toString('utf8')}):reject(Error('Windows 凭据保护失败，请重新填写')));
    child.stdin.end(op==='seal'?Buffer.from(value).toString('base64'):value);
  });
}
export async function githubRequest({op,repo,path='',method='GET',token,body,etag,value},fetcher=fetch){
  if(op==='seal'||op==='unseal')return vault(op,value);
  const headers={Accept:'application/vnd.github+json','User-Agent':'Shiye-Reader'};
  let url;
  if(op==='install'){
    const latest=await githubRequest({op:'latest'},fetcher);
    if(latest.status!==200)throw Error('无法检查发布信息');
    return installWindows(latest.data,fetcher);
  }
  if(op==='latest'){
    url='https://api.github.com/repos/'+releaseRepo+'/releases/latest';method='GET';body=undefined;
  }else{
    if(op!=='github'||!/^[-\w]+\/[-\w.]+$/.test(repo)||/\/\.{1,2}$/.test(repo)||
      !['GET','PUT','DELETE'].includes(method)||!/^[-\w]+$/.test(token)||!token||
      !/^(?:index\.json|snapshots(?:\/[\dW-]+\.json)?|objects\/[a-f0-9-]{36}\.json)?$/.test(path)||
      (method!=='GET'&&!path.endsWith('.json'))||(method==='DELETE'&&!path.startsWith('snapshots/')))throw Error('无效的备份请求');
    url='https://api.github.com/repos/'+repo+(path?'/contents/bookreader/'+path:'');
    headers.Authorization='Bearer '+token;
    if(etag)headers['If-None-Match']=etag;
    if(body)headers['Content-Type']='application/json';
  }
  const r=await fetcher(url,{method,headers,body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(90000)});
  let text='';
  for await(const chunk of r.body||[]){text+=Buffer.from(chunk).toString();if(text.length>2000000)throw Error('GitHub 返回文件过大');}
  return {status:r.status,portable:op==='latest'&&await portable(),etag:r.headers.get('etag')||'',data:text?JSON.parse(text):{}};
}
