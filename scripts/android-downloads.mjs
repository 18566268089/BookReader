import fs from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

export function childPath(root,...parts){
  const base=path.resolve(root),target=path.resolve(base,...parts);
  if(target!==base&&!target.startsWith(base+path.sep))throw new Error('工具路径超出项目目录');
  return target;
}
export function jdkPackage(assets){
  if(!Array.isArray(assets))throw new Error('官方 JDK 元数据格式无效');
  const item=assets.find(item=>item.version?.major===21&&item.binary?.os==='windows'&&item.binary?.architecture==='x64'&&item.binary?.image_type==='jdk');
  const pkg=item?.binary.package;
  if(!pkg||!/^https:\/\//.test(pkg.link)||!/[.]zip$/i.test(new URL(pkg.link).pathname)||!/^[a-f\d]{64}$/i.test(pkg.checksum))throw new Error('官方 JDK 元数据缺少有效的 Windows JDK 21 ZIP / SHA256');
  return {url:pkg.link,checksum:pkg.checksum,algorithm:'sha256'};
}
const xmlText=text=>text.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
const transientCodes=new Set(['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EAI_AGAIN','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT']);
export async function fetchTool(url,options={}, {fetchImpl=fetch,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms)),onRetry=()=>{},attempts=3}={}){
  for(let attempt=0;attempt<attempts;attempt++){
    try{
      const response=await fetchImpl(url,options);
      if(attempt+1<attempts&&(response.status===429||response.status>=500)){
        await response.body?.cancel();onRetry(attempt+1,'HTTP '+response.status);await delay(1000*(attempt+1));continue;
      }
      return response;
    }catch(error){
      if(attempt+1>=attempts||options.signal?.aborted||!transientCodes.has(error.cause?.code||error.code))throw error;
      onRetry(attempt+1,error.cause?.code||error.code);await delay(1000*(attempt+1));
    }
  }
}
export function commandLinePackage(xml){
  const packages=[...xml.matchAll(/<(?:[\w-]+:)?remotePackage\b[^>]*path="cmdline-tools;([^";]+)"[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?remotePackage>/g)];
  // Prefer the explicitly published stable latest package; ignore previews.
  packages.sort((a,b)=>(a[1]==='latest'?-1:b[1]==='latest'?1:b[1].localeCompare(a[1],undefined,{numeric:true})));
  for(const pkg of packages){
    if(/<preview>[^<]*[1-9]|<obsolete>\s*true|channel-[1-9]/.test(pkg[2]))continue;
    for(const archive of pkg[2].matchAll(/<archive>([\s\S]*?)<\/archive>/g)){
      if(!/<host-os>\s*windows\s*<\/host-os>/.test(archive[1]))continue;
      const name=archive[1].match(/<url>\s*([^<]+)\s*<\/url>/)?.[1]?.trim();
      const checksum=archive[1].match(/<checksum\b[^>]*>\s*([a-f\d]+)\s*<\/checksum>/i)?.[1];
      if(!name||!/^commandlinetools-win[^/\\]*\.zip$/.test(name)||!checksum)continue;
      const algorithm=checksum.length===64?'sha256':checksum.length===40?'sha1':null;
      if(!algorithm)continue;
      const license=xml.match(/<license\b[^>]*id="android-sdk-license"[^>]*>([\s\S]*?)<\/license>/)?.[1];
      if(!license)throw new Error('Google SDK 仓库没有返回许可正文，已停止下载');
      return {url:'https://dl.google.com/android/repository/'+name,checksum,algorithm,license:xmlText(license)};
    }
  }
  throw new Error('Google 官方仓库未提供可识别的 Windows 命令行工具包');
}
export async function fileHash(file,algorithm){const hash=createHash(algorithm);for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}
export async function downloadVerified(pkg,file,{fetchImpl=fetch,onProgress=()=>{}}={}){
  try{if((await fileHash(file,pkg.algorithm)).toLowerCase()===pkg.checksum.toLowerCase())return;}catch(error){if(error.code!=='ENOENT')throw error;}
  await fs.mkdir(path.dirname(file),{recursive:true});
  const response=await fetchTool(pkg.url,{signal:AbortSignal.timeout(600000)},{fetchImpl,onRetry:(attempt,reason)=>console.log(`下载连接 ${reason}，重试 ${attempt} / 2…`)});
  if(!response.ok||!response.body)throw new Error('下载失败：HTTP '+response.status);
  const hash=createHash(pkg.algorithm);let bytes=0,last=0;
  const progress=new Transform({transform(chunk,_encoding,done){bytes+=chunk.length;if(bytes>600*1024*1024){done(new Error('工具压缩包超过 600 MB 限制'));return;}hash.update(chunk);if(Date.now()-last>1500){last=Date.now();onProgress(bytes);}done(null,chunk);}});
  await pipeline(response.body,progress,createWriteStream(file));
  if(hash.digest('hex').toLowerCase()!==pkg.checksum.toLowerCase())throw new Error('下载文件校验失败，不会解压或运行该文件；请重新执行准备脚本');
}
