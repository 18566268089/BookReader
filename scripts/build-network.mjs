import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);

export function normalizeProxy(value){
  if(typeof value!=='string'||!value.trim())return null;
  const raw=value.trim();let url;
  try{url=new URL(raw.includes('://')?raw:'http://'+raw);}catch{throw new Error('代理地址无效，请使用 HTTP / Mixed 端口，例如 http://127.0.0.1:7890');}
  if(url.protocol!=='http:'||url.username||url.password||!['','/'].includes(url.pathname)||url.search||url.hash)throw new Error('构建工具需要无账号密码的 HTTP / Mixed 代理地址；请勿填写 SOCKS 或订阅链接');
  return {url:url.origin,host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port||80)};
}
export function windowsProxy(settings){
  if(!settings?.enabled||!settings.server)return null;
  const entries=settings.server.split(';'),perProtocol=new Map(entries.filter(e=>e.includes('=')).map(e=>e.split('=',2).map(s=>s.trim())));
  const value=perProtocol.get('https')||perProtocol.get('http')||(!settings.server.includes('=')?settings.server:null);
  return value?normalizeProxy(value):null;
}
async function readWindowsProxy(){
  if(process.platform!=='win32')return null;
  try{
    const command="$p=Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'; @{enabled=($p.ProxyEnable -eq 1);server=$p.ProxyServer} | ConvertTo-Json -Compress";
    const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:5000});
    return JSON.parse(stdout.replace(/^\uFEFF/,'').trim());
  }catch{return null;}
}
export async function resolveBuildProxy({root,env=process.env,systemProxy=readWindowsProxy}={}){
  let config={};try{config=JSON.parse((await fs.readFile(path.join(root,'android-build.local.json'),'utf8')).replace(/^\uFEFF/,''));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(env.BOOKREADER_PROXY)return normalizeProxy(env.BOOKREADER_PROXY);
  if(config.proxy===false)return null;
  if(config.proxy)return normalizeProxy(config.proxy);
  const fromEnv=env.https_proxy||env.HTTPS_PROXY||env.http_proxy||env.HTTP_PROXY;
  if(fromEnv)return normalizeProxy(fromEnv);
  return windowsProxy(await systemProxy());
}
export function buildProxyEnvironment(proxy,env=process.env){
  if(!proxy)return {...env};
  const noProxy=[env.no_proxy||env.NO_PROXY,'localhost','127.0.0.1','::1'].filter(Boolean).join(',');
  // Java, sdkmanager and Node need separate proxy settings. These affect only
  // this command and its children, never the Windows registry or user profile.
  const javaOptions=`-Dhttp.proxyHost=${proxy.host} -Dhttp.proxyPort=${proxy.port} -Dhttps.proxyHost=${proxy.host} -Dhttps.proxyPort=${proxy.port}`;
  return {...env,BOOKREADER_PROXY:proxy.url,HTTP_PROXY:proxy.url,HTTPS_PROXY:proxy.url,http_proxy:proxy.url,https_proxy:proxy.url,NO_PROXY:noProxy,no_proxy:noProxy,NODE_USE_ENV_PROXY:'1',JAVA_TOOL_OPTIONS:[env.JAVA_TOOL_OPTIONS,javaOptions].filter(Boolean).join(' ')};
}
export async function configureBuildNetwork(root){
  const proxy=await resolveBuildProxy({root});
  console.log(proxy?`下载网络：HTTP 代理 ${proxy.url}`:'下载网络：直连（未检测到启用的 HTTP 代理）');
  if(proxy){
    if(typeof http.setGlobalProxyFromEnv!=='function')throw new Error('自动代理需要 Node.js 24.14 或更新版本；也可在直接联网环境运行');
    http.setGlobalProxyFromEnv(buildProxyEnvironment(proxy));
  }
  return {proxy,env:buildProxyEnvironment(proxy),sdkArgs:proxy?['--proxy=http',`--proxy_host=${proxy.host}`,`--proxy_port=${proxy.port}`]:[]};
}
