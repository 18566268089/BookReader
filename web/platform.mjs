import {checkBackend} from './backend-check.mjs';
const pending=new Map();
let nativeFullscreen=false;
window.bookReaderFullscreenChanged=enabled=>{nativeFullscreen=!!enabled;window.dispatchEvent(new CustomEvent('reader-fullscreen-change',{detail:nativeFullscreen}));};
export function isFullscreen(){return window.BookReaderNative?nativeFullscreen:!!document.fullscreenElement;}
export async function setFullscreen(enabled){
  if(window.BookReaderNative){
    if(!window.BookReaderNative.setFullscreen)throw new Error('当前安装包不支持原生全屏，请更新 APK');
    const result=await nativeCall('setFullscreen',[!!enabled],10000);window.bookReaderFullscreenChanged(result.fullscreen);return;
  }
  if(enabled){if(!document.documentElement.requestFullscreen)throw new Error('当前浏览器不支持全屏');await document.documentElement.requestFullscreen();}
  else if(document.fullscreenElement)await document.exitFullscreen();
}
window.bookReaderNativeResult=(id,result)=>{
  const task=pending.get(id);if(!task)return;clearTimeout(task.timer);pending.delete(id);
  if(result.error)task.reject(new Error(result.error));else task.resolve(result);
};
export function nativeCall(method,args,timeout=120000){
  return new Promise((resolve,reject)=>{const id=crypto.randomUUID();const timer=setTimeout(()=>{pending.delete(id);reject(new Error('操作超时，请重试'));},timeout);pending.set(id,{resolve,reject,timer});
    try{window.BookReaderNative[method](id,...args);}catch(e){clearTimeout(timer);pending.delete(id);reject(e);}
  });
}
export const canNarrate=()=>!!window.BookReaderNative?.speak||!!window.speechSynthesis;
let tab;
export async function lanRequest(op,value=''){
  if(window.BookReaderNative){
    if(!window.BookReaderNative.lanRequest)throw Error('请更新 Android 安装包');
    return (await nativeCall('lanRequest',[op,value],95000)).value;
  }
  tab??=crypto.randomUUID();
  const response=await fetch('/api/lan',{method:'POST',headers:{'Content-Type':'application/json','X-BookReader':'1'},
    body:JSON.stringify({owner:tab,op,value}),keepalive:op==='stop',signal:AbortSignal.timeout(95000)});
  if(response.status===404)throw Error('请重新启动 Windows 阅读器服务');
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'同步服务不可用');
  return data.value;
}
let browserBattery;
export async function getReaderStatus(){
  try{
    if(window.BookReaderNative?.getReaderStatus)return await nativeCall('getReaderStatus',[],5000);
    if(!globalThis.navigator?.getBattery)return {};
    browserBattery ||= navigator.getBattery();
    const battery=await browserBattery;
    return {level:battery.level,charging:battery.charging};
  }catch{return {};}
}
export function narrate(text,rate){
  if(window.BookReaderNative?.speak)return nativeCall('speak',[text,String(rate)]);
  return new Promise((resolve,reject)=>{const utter=new SpeechSynthesisUtterance(text);utter.lang='zh-CN';utter.rate=rate;utter.onend=resolve;utter.onerror=()=>reject(new Error('朗读不可用，请检查系统中文语音包'));window.speechSynthesis.speak(utter);});
}
export function stopNarration(){window.speechSynthesis?.cancel();if(window.BookReaderNative?.stopSpeech)nativeCall('stopSpeech',[]).catch(()=>{});}
export async function fetchPage(url,search){
  if(window.BookReaderNative){
    if(!search)return nativeCall('fetchPage',[url],35000);
    if(!window.BookReaderNative.postSearch)throw new Error('请更新 APK 后使用表单搜索');
    return nativeCall('postSearch',[url,search.referer,search.body],35000);
  }
  await checkBackend();
  try{
    const response=await fetch('/api/fetch',{method:'POST',headers:{'Content-Type':'application/json','X-BookReader':'1'},body:JSON.stringify({url,search}),signal:AbortSignal.timeout(30000)});
    const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error||'抓取失败'),{code:result.code});return result;
  }catch(e){if(e.name==='TimeoutError')throw new Error('请求超时，请检查网络');throw e;}
}
export async function saveFile(filename,data,mime='text/plain;charset=utf-8'){
  const bytes=typeof data==='string'?new TextEncoder().encode(data):data;
  if(window.BookReaderNative){
    // Android's Binder/WebView bridge has practical message-size limits.
    const id=(await nativeCall('beginSave',[filename,mime.split(';')[0]])).saveId;
    for(let i=0;i<bytes.length;i+=49152){let s='';for(const b of bytes.subarray(i,i+49152))s+=String.fromCharCode(b);await nativeCall('appendSave',[id,btoa(s)]);}
    return nativeCall('finishSave',[id],300000);
  }
  const url=URL.createObjectURL(new Blob([bytes],{type:mime}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
