import {jdkPackage} from './android-downloads.mjs';
const microsoftZip='https://aka.ms/download-jdk/microsoft-jdk-21.0.13.1-1-windows-x64.zip';
export function sha256Value(text){const value=text.trim().match(/^([a-f\d]{64})(?:\s|$)/i)?.[1];if(!value)throw new Error('官方 SHA256 文件格式无效');return value.toLowerCase();}
export function jdkSources(readText){
  return [
    {name:'Microsoft OpenJDK 21 官方站点',package:async()=>({url:microsoftZip,checksum:sha256Value(await readText(microsoftZip+'.sha256sum.txt')),algorithm:'sha256'})},
    {name:'Eclipse Adoptium 官方 API',package:async()=>jdkPackage(JSON.parse(await readText('https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=windows')))},
    // Published by the official Temurin API; permits using a verified archive
    // even when the metadata API is blocked. TLS and SHA256 remain mandatory.
    {name:'Temurin 21 官方发布包（备用）',package:async()=>({url:'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_x64_windows_hotspot_21.0.13.1_2.zip',checksum:'bbebea1469996b276683c9299c227b294f85c847039c82633218186a4ad4fbf2',algorithm:'sha256'})}
  ];
}
export async function downloadFromSources(sources,download,onFailure=()=>{}){
  const errors=[];
  for(const source of sources){
    try{const pkg=await source.package();const archive=await download(pkg,source.name);return {pkg,archive};}
    catch(error){const reason=error.message+(error.cause?.code?' ('+error.cause.code+')':'');errors.push(source.name+'：'+reason);onFailure(source.name,reason);}
  }
  throw new Error('所有官方 JDK 下载来源均失败：\n'+errors.join('\n')+'\n如果浏览器能下载，请运行 Setup-Android-Proxy.cmd 并填写代理软件的 HTTP / Mixed 地址。');
}
