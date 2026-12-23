import {objectOptions,searchTemplate} from './legado-syntax.mjs';
import {safeHttpUrl,uid} from './core.mjs';
import {encodeForm} from './form-codec.mjs';
import {pageRoot,ruleList,ruleText,validateRule,cleanupRule} from './legado-rules.mjs';

export const sourceLimit=100;
const fields={
  ruleSearch:['bookList','name','bookUrl','author'],
  ruleBookInfo:['init','name','author','tocUrl'],
  ruleToc:['chapterList','chapterName','chapterUrl','nextTocUrl'],
  ruleContent:['content','nextContentUrl']
};
const lists=new Set(['bookList','init','chapterList']);
function group(input,name){
  let raw=input[name]||{};
  if(typeof raw==='string'){
    try{raw=objectOptions(raw);}catch{throw Error(name+' 不是有效的 JSON');}
  }
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error(name+' 格式无效');
  const result={};
  if(name==='ruleContent'&&raw.replaceRegex){
    if(typeof raw.replaceRegex!=='string')throw Error('正文替换格式无效');
    cleanupRule(raw.replaceRegex);
    result.replaceRegex=raw.replaceRegex;
  }
  if(name==='ruleBookInfo'&&raw.put){
    result.put={};
    for(const [key,path] of Object.entries(raw.put)){
      if(!/^[a-zA-Z]\w{0,30}$/.test(key))throw Error('变量名称无效');
      result.put[key]=validateRule(path);
    }
  }
  for(const key of fields[name]){
    if(!raw[key])continue;
    try{
      let value=raw[key].trim();
      if(name==='ruleBookInfo')value=value.replace(/@put:\{\s*([a-zA-Z]\w{0,30})\s*:\s*([\w$.]+)\s*\}/g,(_,k,path)=>{
        (result.put??={})[k]=validateRule(path);
        return '';
      });
      if(value)result[key]=validateRule(value,lists.has(key));
    }
    catch(error){throw Error(name+'.'+key+' · '+error.message);}
  }
  return result;
}
function sameSite(path,base){
  if(!path||/^(?:#|javascript:)/i.test(path.trim()))throw Error('规则未取得有效链接');
  const url=safeHttpUrl(path,base);
  if(new URL(url).origin!==new URL(base).origin)throw Error('暂不支持跨站书源链接');
  return url;
}

export function normalizeLegado(input){
  const saved=input?.bookSourceUrl?null:input?.legado,raw=saved||input;
  if(!raw||typeof raw!=='object'||Number(raw.bookSourceType||0)!==0)throw Error('仅支持文字小说书源');
  if(raw.loginUrl&&!/^https?:\/\//i.test(raw.loginUrl))throw Error('需要脚本或登录状态');
  if(raw.header){
    let headers=raw.header;
    try{headers=objectOptions(headers);}catch{throw Error('暂不支持动态请求头');}
    if(!headers||typeof headers!=='object'||Array.isArray(headers)||
        Object.keys(headers).some(k=>!['user-agent','accept-language','accept','referer','content-type'].includes(k.toLowerCase())))throw Error('暂不支持自定义请求头');
  }
  const url=safeHttpUrl(String(saved?input.url:raw.bookSourceUrl).trim());
  const name=String((saved?input.name:raw.bookSourceName)||new URL(url).hostname).trim().slice(0,60);
  const searchUrl=searchTemplate(String(raw.searchUrl||''));
  const indexSearch=raw.indexSearch===true;
  if(!searchUrl||searchUrl.length>4096)throw Error('缺少搜索链接或链接过长');
  const legado={searchUrl,...(indexSearch?{indexSearch}:{}),bookSourceGroup:String(raw.bookSourceGroup||'').slice(0,120)};
  for(const groupName of Object.keys(fields))legado[groupName]=group(raw,groupName);
  if(!legado.ruleToc.chapterUrl)legado.ruleToc.chapterUrl='href';
  if(!legado.ruleSearch.bookUrl)legado.ruleSearch.bookUrl='href';
  for(const [section,keys] of Object.entries({ruleSearch:['bookList','name','bookUrl'],ruleToc:['chapterList','chapterName','chapterUrl'],ruleContent:['content']})){
    for(const key of keys)if(!legado[section][key])throw Error('缺少 '+section+'.'+key);
  }
  if(JSON.stringify(legado).length>24000)throw Error('书源规则过长');
  const source={id:saved&&input.id||uid(),name,url,enabled:input.enabled!==false,searchUrl:'',
    selectors:{result:'',catalog:'',content:''},legado};
  if(typeof source.id!=='string'||!/^[\w-]{1,80}$/.test(source.id))throw Error('书源 ID 无效');
  if(saved&&Number.isSafeInteger(input.updatedAt))source.updatedAt=input.updatedAt;
  legadoRequest(source,'测试');
  return source;
}

export function legadoRequest(source,keyword){
  const template=source.legado.searchUrl;
  if(source.legado.indexSearch)return {url:sameSite(template,source.url)};
  if(/<js\b|@js:|^js:|@get:|@put:/i.test(template)||!/\{\{key\}\}/i.test(template))throw Error('搜索链接需使用 {{key}}，暂不支持脚本');
  const at=template.search(/,\s*\{/);
  const route=(at<0?template:template.slice(0,at)).trim();
  let options={};
  if(at>=0){
    try{options=objectOptions(template.slice(at+1));}catch{throw Error('搜索请求选项不是标准 JSON');}
  }
  if(options&&typeof options==='object'){
    for(const name of ['retry','type','cacheTime','delayTime'])delete options[name];
    if(options.headers&&Object.keys(options.headers).length&&Object.keys(options.headers).every(k=>/^(user-agent|accept|accept-language|content-type|referer)$/i.test(k)))delete options.headers;
  }
  if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!['method','body','charset'].includes(k)))throw Error('暂不支持此搜索请求选项');
  const method=String(options.method||'GET').toUpperCase(),charset=String(options.charset||'utf-8').trim();
  if(!/^(?:utf-?8|gbk|gb2312|gb18030)$/i.test(charset))throw Error('不支持此搜索编码');
  const key=encodeForm(new URLSearchParams([['',keyword]]),charset).slice(1);
  function expand(value,encoded){
    if(typeof value!=='string'||value.replace(/\{\{(?:key|page|baseUrl)\}\}/gi,'').includes('{{'))throw Error('暂不支持动态搜索表达式');
    return value.replace(/\{\{baseUrl\}\}/gi,()=>source.url.replace(/\/$/,'')).replace(/\{\{page\}\}/gi,'1').replace(/\{\{key\}\}/gi,()=>encoded);
  }
  const url=sameSite(expand(route,key.replaceAll('+','%20')),source.url);
  if(method==='GET'&&!options.body)return {url};
  if(method!=='POST'||!options.body)throw Error('仅支持 GET 或表单 POST 搜索');
  const body=expand(options.body,key).split('&').map(field=>field.split('=').map(part=>
    part.replace(/[^A-Za-z0-9*._%+~-]+/gu,s=>encodeForm(new URLSearchParams([['',s]]),charset).slice(1))).join('=')).join('&').replaceAll('~','%7E');
  if(!body.includes('=')||body.length>4096||!/^[A-Za-z0-9*._%+&=-]+$/.test(body))throw Error('暂不支持非表单 POST 请求');
  return {url,search:{referer:source.url,body}};
}

export function previewSources(text,current){
  if(typeof text!=='string'||text.length>4194304)throw Error('书源文件过大，请分批导入');
  let value;
  try{value=JSON.parse(text.trim());}catch{throw Error('无法解析 JSON，请检查文件或粘贴的内容');}
  const input=Array.isArray(value)?value:[value];
  if(!input.length||input.length>1000)throw Error('请一次预览 1 至 1000 个书源');
  const seen=new Set();
  return input.map((raw,i)=>{
    try{
      if(!raw?.bookSourceUrl)throw Error('缺少 bookSourceUrl');
      const source=normalizeLegado(raw);
      if(seen.has(source.url))throw Error('本批次地址重复');
      seen.add(source.url);
      const previous=current.find(s=>s.url===source.url);
      const warning=raw.enabledCookieJar||raw.header||raw.loginUrl||raw.jsLib||raw.loginCheckJs?'仅尝试公开页面，使用默认请求头，不执行脚本或保存登录信息。':'';
      return {name:source.name,source,previous,warning};
    }catch(error){return {name:String(raw?.bookSourceName||'第 '+(i+1)+' 项').slice(0,60),error:error.message.slice(0,160)};}
  });
}

export function mergeSources(current,selected,now=Date.now()){
  const result=current.slice();
  for(const {source,previous} of selected){
    const at=result.findIndex(s=>s.url===source.url);
    if((at>=0?result[at]:undefined)!==previous)throw Error('书源列表已变化，请重新预览');
    if(previous)result[at]={...source,id:previous.id,enabled:previous.enabled,updatedAt:now};
    else result.push({...source,updatedAt:now});
  }
  if(result.length>sourceLimit)throw Error('最多保存 '+sourceLimit+' 个书源，请减少勾选数量');
  return result;
}

export function legadoResults(html,base,source,keyword=''){
  const rule=source.legado.ruleSearch,results=[],seen=new Set();
  const root=pageRoot(html);
  for(const row of ruleList(root,rule.bookList)){
    const title=ruleText(row,rule.name);
    if(!title)continue;
    const author=ruleText(row,rule.author).slice(0,120);
    if(source.legado.indexSearch&&![title,author].some(s=>s.toLowerCase().includes(keyword.toLowerCase())))continue;
    const link=ruleText(row,rule.bookUrl,false,{baseUrl:source.url.replace(/\/$/,'')}).split('\n')[0];
    if(!link)continue;
    let url;
    try{url=sameSite(link,base);}catch{continue;}
    if(seen.has(url))continue;
    seen.add(url);
    results.push({title:title.slice(0,200),author,url,sourceId:source.id,sourceName:source.name});
    if(results.length>=60)break;
  }
  return {results};
}

async function page(fetch,url){
  const res=await fetch(url);
  return {base:res.url||url,root:pageRoot(res.html)};
}
export async function legadoCatalog(fetch,book,source){
  const {ruleBookInfo:info,ruleToc:toc}=source.legado;
  let {root,base}=await page(fetch,book.url);
  const detail=info.init?ruleList(root,info.init)[0]||root:root;
  const title=ruleText(detail,info.name)||book.title,author=ruleText(detail,info.author)||book.author||'佚名';
  const context={baseUrl:base};
  for(const [key,path] of Object.entries(info.put||{}))context[key]=ruleText(detail,path);
  const path=ruleText(detail,info.tocUrl,false,context);
  const tocUrl=path?sameSite(path,base):base;
  if(tocUrl!==base)({root,base}=await page(fetch,tocUrl));
  const chapters=[],seen=new Set(),visited=new Set();
  while(true){
    if(visited.size>=30||visited.has(base))throw Error('书源目录分页重复或超过 30 页');
    visited.add(base);
    for(const node of ruleList(root,toc.chapterList)){
      const name=ruleText(node,toc.chapterName),link=ruleText(node,toc.chapterUrl,false,{...context,baseUrl:base});
      if(!name||!link||/^(?:javascript:|#)/i.test(link.trim()))continue;
      const url=sameSite(link.split('\n')[0],base);
      if(seen.has(url))continue;
      if(seen.size>=20000)throw Error('书籍超过 20000 章');
      chapters.push({title:name,url,text:''});seen.add(url);
    }
    const next=ruleText(root,toc.nextTocUrl,false,{...context,baseUrl:base});
    if(!next)break;
    const nextUrl=sameSite(next,base);
    if(visited.size>=30||visited.has(nextUrl))throw Error('书源目录分页重复或超过 30 页');
    ({root,base}=await page(fetch,nextUrl));
  }
  if(!chapters.length)throw Error('书源目录规则未匹配章节，请检查 ruleToc');
  return {title,author,sourceUrl:book.url,chapters};
}

export async function legadoChapter(fetch,chapter,rules,bookName=''){
  const context={title:chapter.title,'chapter.title':chapter.title,'book.name':bookName};
  const {content,nextContentUrl,replaceRegex}=group({ruleContent:rules},'ruleContent');
  if(!content)throw Error('缺少书源正文规则');
  const visited=new Set(),parts=[];
  let url=chapter.url;
  while(url){
    if(visited.size>=20||visited.has(url))throw Error('书源正文分页重复或超过 20 页');
    visited.add(url);
    const {root,base}=await page(fetch,url);
    const text=ruleText(root,content,true,context);
    if(!text)throw Error('书源正文规则未取得内容，请检查 ruleContent');
    parts.push(text);
    const next=ruleText(root,nextContentUrl,false,{baseUrl:base});
    url=next?sameSite(next,base):null;
  }
  const joined=parts.join('\n\n');
  const text=replaceRegex?cleanupRule(replaceRegex,context)(joined):joined;
  if(!text)throw Error('正文清理后为空，请检查 replaceRegex');
  return {...chapter,text};
}
