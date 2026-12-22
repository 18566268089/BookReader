import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {unzip} from '../web/epub.mjs';
import {releaseInfo,version} from '../web/release.mjs';

const root=process.env.BOOKREADER_INSTALL_ROOT||fileURLToPath(new URL('../',import.meta.url));
export function verifyBundle(zip,signature,der){
  const key=createPublicKey({key:der,format:'der',type:'spki'});
  if(!verify('sha256',zip,key,signature))throw Error('Windows 更新签名校验失败');
}
export async function installBundle(folder,zip,signature,next){
  if(!/^\d+\.\d+\.\d+$/.test(next))throw Error('版本号无效');
  const der=await fs.readFile(path.join(folder,'release-public.der'));
  verifyBundle(zip,signature,der);
  const files=await unzip(zip),key=files.get('release-public.der');
  if(!key||!der.equals(key)||!files.has('scripts/server.mjs')||
      !new TextDecoder().decode(files.get('web/release.mjs')).includes("version='"+next+"'"))throw Error('更新包版本或签名身份不符');
  const updates=path.join(folder,'.updates');
  await fs.mkdir(updates,{recursive:true});
  const target=await fs.mkdtemp(path.join(updates,next+'-'));
  for(const [name,data] of files){
    if(!/^(?:(?:scripts|web)\/[\w-]+\.(?:mjs|html|css|svg)|Start-BookReader\.cmd|release-public\.der)$/.test(name))
      throw Error('更新包包含不支持的路径');
    const dest=path.join(target,name);
    await fs.mkdir(path.dirname(dest),{recursive:true});
    await fs.writeFile(dest,data,{flag:'wx'});
  }
  const temp=path.join(target,'current.tmp');
  await fs.writeFile(temp,path.basename(target));
  await fs.rename(temp,path.join(updates,'current'));
}
export async function portable(){
  try{await fs.access(path.join(root,'release-public.der'));return true;}catch{return false;}
}
export async function installWindows(release,fetcher=fetch){
  if(!await portable())throw Error('请先下载并解压正式便携版');
  const next=releaseInfo(release,version,true);
  if(!next)throw Error('未发现更新');
  const read=async(url,max)=>{
    const r=await fetcher(url,{signal:AbortSignal.timeout(90000)});
    if(!r.ok)throw Error('下载更新失败，HTTP '+r.status);
    const parts=[];let n=0;
    for await(const chunk of r.body){n+=chunk.length;if(n>max)throw Error('更新文件过大');parts.push(chunk);}
    return Buffer.concat(parts);
  };
  const zip=await read(next.url,next.size);
  if(zip.length!==next.size||createHash('sha256').update(zip).digest('hex')!==next.sha256)throw Error('更新包摘要校验失败');
  await installBundle(root,zip,await read(next.url+'.sig',8192),next.version);
  return {ok:true};
}
