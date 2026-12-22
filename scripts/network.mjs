import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import {createGunzip,createInflate,createBrotliDecompress} from 'node:zlib';
import {safeHttpUrl, decodeText} from '../web/core.mjs';
import {validateTarget,selectResolvedAddress} from './address-policy.mjs';
export {isPublicAddress} from './address-policy.mjs';

// Dependencies are injectable so DNS, redirects and TLS options can be checked
// without contacting a real site or opening local test sockets.
export function createPageFetcher({lookup=dns.lookup,httpGet=http.get,httpsGet=https.get,httpRequest=http.request,httpsRequest=https.request}={}) {
 return function fetchPage(raw,search,redirects=0) {
  return new Promise((resolve,reject)=>{
    let url;try{url=new URL(safeHttpUrl(raw));validateTarget(url);}catch(e){reject(e);return;}
    const headers={'User-Agent':'BookReader/0.1 (personal offline reading)','Accept':'text/html,application/xhtml+xml,application/json;q=0.9','Accept-Language':'zh-CN,zh;q=0.9,en;q=0.6','Accept-Encoding':'identity','Referer':new URL('.',url).href};
    let send=url.protocol==='https:'?httpsGet:httpGet;
    if(search){
      const referer=safeHttpUrl(search.referer);
      if(new URL(referer).origin!==url.origin)throw new Error('搜索表单必须与书源页面同源');
      if(typeof search.body!=='string'||search.body.length>4096||!/^[A-Za-z0-9*._%+&=-]+$/.test(search.body)||!search.body.includes('='))throw new Error('搜索表单格式无效');
      Object.assign(headers,{Referer:referer,Origin:url.origin,'Content-Type':'application/x-www-form-urlencoded','Content-Length':search.body.length});
      send=url.protocol==='https:'?httpsRequest:httpRequest;
    }
    const request=send(url,{
      headers,method:search?'POST':'GET',
      lookup(host,options,callback){
        lookup(host,{all:true},(error,addresses)=>{
          if(error)return callback(new Error('无法解析网站域名，请检查网络或 DNS 设置'));
          let selected;try{selected=selectResolvedAddress(url,addresses);}catch(error){callback(error);return;}
          if(options.all)callback(null,[selected]);else callback(null,selected.address,selected.family);
        });
      }
    },response=>{
      const status=response.statusCode;
      if(status>=300&&status<400&&response.headers.location){
        response.resume();
        if(redirects>=5)return reject(new Error('网站重定向次数过多'));
        let next;try{next=safeHttpUrl(response.headers.location,url);}catch(e){reject(e);return;}
        resolve(fetchPage(next,status===307||status===308?search:undefined,redirects+1));return;
      }
      if(status!==200){response.resume();reject(new Error(`网站返回 HTTP ${status}${[403,429].includes(status)?'，可能需要验证或限制访问':''}`));return;}
      const type=response.headers['content-type']||'';
      if(type && !/text\/|application\/(?:xhtml|json\b|[\w.-]+\+json\b)/i.test(type)){response.resume();reject(new Error('链接没有返回网页或 JSON 文本'));return;}
      const encoding=(response.headers['content-encoding']||'identity').trim().toLowerCase();
      const decoder=encoding==='gzip'?createGunzip():encoding==='deflate'?createInflate():encoding==='br'?createBrotliDecompress():null;
      if(encoding!=='identity'&&!decoder){response.resume();reject(new Error('网站返回了不支持的压缩格式：'+encoding));return;}
      const body=decoder?response.pipe(decoder):response;
      const chunks=[];let size=0,packed=0;
      response.on('data',chunk=>{packed+=chunk.length;if(packed>4*1024*1024){const error=new Error('压缩网页超过 4 MB 限制');request.destroy(error);decoder?.destroy(error);reject(error);}});
      body.on('data',chunk=>{size+=chunk.length;if(size>4*1024*1024){const error=new Error('网页解压后超过 4 MB 限制');request.destroy(error);decoder?.destroy(error);reject(error);return;}chunks.push(chunk);});
      response.on('error',reject);
      body.on('error',reject);
      body.on('end',()=>{
        const bytes=Buffer.concat(chunks),head=bytes.subarray(0,4096).toString('latin1');
        const charset=type.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]||head.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
        resolve({url:url.href,html:decodeText(bytes,charset)});
      });
    });
    const timer=setTimeout(()=>request.destroy(new Error('连接超时（25 秒），请检查网络后重试')),25000);
    request.on('close',()=>clearTimeout(timer));request.on('error',reject);
    if(search)request.end(search.body);
  });
 };
}
export const fetchPage=createPageFetcher();
