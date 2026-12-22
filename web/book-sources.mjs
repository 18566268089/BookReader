import {safeHttpUrl,uid} from './core.mjs';
import {challengeType} from './chapter-analysis.mjs';

export function normalizeBookSource(input){
  if(input.id&&!/^[a-zA-Z0-9_-]{1,80}$/.test(input.id))throw new Error('书源 ID 无效');
  const url=safeHttpUrl(String(input.url||'').trim());
  const searchUrl=String(input.searchUrl||'').trim();
  if(searchUrl){
    if(!searchUrl.includes('{keyword}'))throw new Error('搜索链接需包含 {keyword}，用于替换书名或作者');
    if(new URL(safeHttpUrl(searchUrl.replaceAll('{keyword}','test'),url)).origin!==new URL(url).origin)throw new Error('搜索链接需与书源网站同域');
  }
  return {id:input.id||uid(),name:String(input.name||new URL(url).hostname).trim().slice(0,60),url,searchUrl,
    ...(Number.isSafeInteger(input.updatedAt)?{updatedAt:input.updatedAt}:{}),
    enabled:input.enabled!==false,selectors:Object.fromEntries(['result','catalog','content'].map(k=>[k,String(input.selectors?.[k]||'').trim().slice(0,500)]))};
}
export function sourceSearchUrl(source,keyword,form){
  if(source.searchUrl)return safeHttpUrl(source.searchUrl.replaceAll('{keyword}',encodeURIComponent(keyword)),source.url);
  // This site advertises a POST form but also accepts this verified GET route.
  if(/^(?:www\.)?sudugu\.cc$/i.test(new URL(source.url).hostname)){
    const url=new URL('/modules/article/search.php',source.url);
    url.search=new URLSearchParams({searchkey:keyword,action:'login',searchtype:'articlename'}).toString();
    return url.href;
  }
  if(!form||form.method.toLowerCase()!=='get')return null;
  const url=new URL(safeHttpUrl(form.action||source.url,source.url));
  if(url.origin!==new URL(source.url).origin)return null;
  for(const [name,value] of form.fields||[])url.searchParams.set(name,value);
  url.searchParams.set(form.queryName,keyword);
  return url.href;
}
// TextEncoder only writes UTF-8. Build the two-byte GBK table on demand for legacy forms.
let gbkCodes;
function encodeForm(params,charset){
  if(!/^gb(?:k|2312|18030)/i.test(charset))return params.toString();
  if(!gbkCodes){
    gbkCodes=new Map();
    const decoder=new TextDecoder('gbk'),pair=new Uint8Array(2);
    for(let hi=0x81;hi<=0xfe;hi++)for(let lo=0x40;lo<=0xfe;lo++){
      if(lo===0x7f)continue;
      pair[0]=hi;pair[1]=lo;
      const char=decoder.decode(pair);
      if(char!=='�')gbkCodes.set(char,'%'+hi.toString(16)+'%'+lo.toString(16));
    }
  }
  const encode=value=>Array.from(value,char=>{
    if(char.charCodeAt(0)<128)return new URLSearchParams([['',char]]).toString().slice(1);
    return gbkCodes.get(char)||encodeURIComponent('&#'+char.codePointAt(0)+';');
  }).join('');
  return [...params].map(([name,value])=>encode(name)+'='+encode(value)).join('&');
}
function searchRequest(base,source,keyword,form){
  const url=sourceSearchUrl({...source,url:base},keyword,form);
  if(url)return {url};
  if(form?.method!=='post')return null;
  const action=safeHttpUrl(form.action||base,base);
  if(new URL(action).origin!==new URL(base).origin)throw new Error('搜索表单必须与书源页面同源');
  const params=new URLSearchParams(form.fields);
  params.set(form.queryName,keyword);
  const body=encodeForm(params,form.charset);
  if(body.length>4096)throw new Error('搜索表单过长，请检查书源');
  return {url:action,search:{referer:base,body}};
}
export function collectDetailResult({title='',author='',chapterCount=0,selfLink=false,novelMetadata=false},base,source,keyword){
  if(new URL(base).pathname==='/'||chapterCount<2||(!selfLink&&!novelMetadata))return null;
  title=title.trim();author=author.trim();
  if(!title||title.length>100||!keyword.trim().toLowerCase().split(/\s+/).every(term=>(title+' '+author).toLowerCase().includes(term)))return null;
  return {title,author,url:safeHttpUrl(base),sourceId:source.id,sourceName:source.name};
}
export function collectSourceResults(records,base,source,keyword){
  const terms=keyword.trim().toLowerCase().split(/\s+/),seen=new Set(),results=[];
  for(const record of records){
    const title=String(record.title||'').trim().replace(/^[《\[]|[》\]]$/g,'');
    if(!title||title.length>100||/^(?:第.{1,20}[章回节]|下一页|上一页|首页|登录|注册|目录|返回|搜索|更多)/.test(title))continue;
    const text=(title+' '+(record.author||'')+' '+(record.context||'')).toLowerCase();
    if(!terms.every(term=>text.includes(term)))continue;
    let url;try{url=safeHttpUrl(record.href,base);}catch{continue;}
    if(new URL(url).origin!==new URL(base).origin||url===safeHttpUrl(base)||seen.has(url))continue;
    seen.add(url);results.push({title,url,author:String(record.author||'').trim(),sourceId:source.id,sourceName:source.name});
    if(results.length>=60)break;
  }
  return results;
}
export function parseSourcePage(html,base,source,keyword){
  const doc=new DOMParser().parseFromString(html,'text/html');
  const challenge=challengeType({title:doc.title,text:doc.body?.textContent||''});
  if(challenge)throw new Error('网站返回登录或验证页面，暂时无法在书城搜索');
  let searchPageUrl=null;
  for(const a of doc.querySelectorAll('a[href]')){
    if(!/^(?:搜索小说|小说搜索|站内搜索|搜书|搜索)$/.test(a.textContent.trim()))continue;
    try{const url=safeHttpUrl(a.getAttribute('href'),base);if(new URL(url).origin===new URL(base).origin&&url!==safeHttpUrl(base)){searchPageUrl=url;break;}}catch{}
  }
  // Inspect forms before removing site navigation. Never submit login or upload forms.
  let form=null;
  for(const item of doc.querySelectorAll('form')){
    if(item.querySelector('input[type=password],input[type=file]'))continue;
    const query=[...item.querySelectorAll('input[name]:enabled')].find(n=>n.name&&(n.type==='search'||n.type==='text'&&/^(?:searchkey|keyword|keywords|key|q|s|wd|search|query|searchword|searchtxt|bookname|search_key)$/i.test(n.name)));
    if(!query)continue;
    let action;try{action=safeHttpUrl(item.getAttribute('action')||base,base);}catch{continue;}
    if(new URL(action).origin!==new URL(base).origin)continue;
    const method=(item.getAttribute('method')||'get').trim().toLowerCase();
    if(method!=='get'&&method!=='post')continue;
    if(method==='post'&&item.enctype!=='application/x-www-form-urlencoded')continue;
    const fields=[];
    for(const field of item.querySelectorAll('input[name]:enabled,select[name]:enabled')){
      if(!field.name||field.name===query.name)continue;
      if(field.tagName==='SELECT'){
        for(const option of field.selectedOptions)if(!option.disabled)fields.push([field.name,option.value]);
      }else if(field.type==='hidden'||field.checked)fields.push([field.name,field.value]);
    }
    const submit=item.querySelector('input[type=submit]:enabled,button[type=submit]:enabled,button:not([type]):enabled');
    if(method==='post'&&submit?.name)fields.push([submit.name,submit.value]);
    const charset=item.getAttribute('accept-charset')||doc.querySelector('meta[charset]')?.getAttribute('charset')||
      doc.querySelector('meta[http-equiv="content-type" i]')?.content.match(/charset\s*=\s*([\w-]+)/i)?.[1]||'utf-8';
    const candidate={action,method,queryName:query.name,fields,charset};
    if(method==='get'){form=candidate;break;}
    form??=candidate;
  }
  doc.querySelectorAll('script,style,iframe,noscript,nav,header,footer').forEach(n=>n.remove());
  let anchors;
  try{anchors=doc.querySelectorAll(source.selectors?.result||'a[href]');}catch{throw new Error('搜索结果 CSS 选择器无效，请编辑书源');}
  const records=[...anchors].map(item=>{
    const a=item.matches('a[href]')?item:item.querySelector('h2 a[href],h3 a[href],.bookname a[href],a[href]');
    if(!a)return {};
    const row=item.matches('a')?a.closest('tr,li,article,.bookbox,.book-item,.result-item,.novelslist')||a.parentElement:item;
    const context=row?.textContent?.replace(/\s+/g,' ').slice(0,500)||'';
    const author=row?.querySelector('.author,.book-author,[itemprop="author"]')?.textContent||context.match(/作者\s*[:：]\s*([^\s]{1,30})/)?.[1]||'';
    return {title:a.textContent,href:a.getAttribute('href'),context,author};
  });
  const nameMeta=doc.querySelector('meta[property="og:novel:book_name"],meta[name="og:novel:book_name"]');
  const titleLink=doc.querySelector('h1 a[href],.book-title a[href],.bookname a[href]');
  let selfLink=false;try{selfLink=!!titleLink&&safeHttpUrl(titleLink.getAttribute('href'),base)===safeHttpUrl(base);}catch{}
  const chapterCount=[...doc.querySelectorAll('a[href]')].filter(a=>/第\s*.{1,20}[章回节]|chapter\s+\d/i.test(a.textContent)).length;
  const detail=collectDetailResult({title:nameMeta?.content||titleLink?.textContent||doc.querySelector('h1')?.textContent||'',
    author:doc.querySelector('meta[property="og:novel:author"],meta[name="og:novel:author"]')?.content||doc.body?.textContent.match(/作者\s*[:：]\s*([^\s]{1,30})/)?.[1]||'',
    chapterCount,selfLink,novelMetadata:!!nameMeta},base,source,keyword);
  const results=collectSourceResults(records,base,source,keyword);
  return {results:detail?[detail,...results.filter(r=>r.url!==detail.url)]:results,form,searchPageUrl};
}
export async function searchBookSources(sources,keyword,{fetchPage,parsePage=parseSourcePage,onUpdate=()=>{},shouldStop=()=>false}={}){
  const enabled=sources.filter(s=>s.enabled),groups=new Map(),statuses=new Map();let cursor=0;
  const snapshot=()=>({results:enabled.flatMap(s=>groups.get(s.id)||[]),statuses:enabled.map(s=>({sourceId:s.id,sourceName:s.name,...statuses.get(s.id)}))});
  async function worker(){
    while(cursor<enabled.length&&!shouldStop()){
      const source=enabled[cursor++];statuses.set(source.id,{state:'searching'});
      if(!shouldStop())onUpdate(snapshot());
      try{
        let target=searchRequest(source.url,source,keyword);
        if(!target){
          const home=await fetchPage(source.url);if(shouldStop())return;
          let base=home.url||source.url,parsed=parsePage(home.html,base,source,keyword);
          target=searchRequest(base,source,keyword,parsed.form);
          if(!target&&parsed.searchPageUrl){
            const entry=safeHttpUrl(parsed.searchPageUrl,base);
            if(new URL(entry).origin!==new URL(base).origin)throw new Error('搜索入口不在书源网站内');
            const search=await fetchPage(entry);if(shouldStop())return;
            base=search.url||entry;parsed=parsePage(search.html,base,source,keyword);
            target=searchRequest(base,source,keyword,parsed.form);
          }
          if(!target){
            groups.set(source.id,parsed.results);
            statuses.set(source.id,{state:'done',message:parsed.results.length?'已匹配书源页面中的书籍':'未找到匹配书籍或可识别的搜索入口，可填写搜索链接'});
            if(!shouldStop())onUpdate(snapshot());continue;
          }
        }
        const response=await fetchPage(target.url,target.search);if(shouldStop())return;
        const parsed=parsePage(response.html,response.url||target.url,source,keyword);
        const empty=/^(?:www\.)?sudugu\.cc$/i.test(new URL(source.url).hostname)?'未找到结果，请输入完整书名；速读谷不支持模糊搜索':'未找到匹配书籍；如网站有结果，请设置结果 CSS 选择器';
        groups.set(source.id,parsed.results);statuses.set(source.id,{state:'done',message:parsed.results.length?`找到 ${parsed.results.length} 本书`:empty});
      }catch(error){statuses.set(source.id,{state:'error',message:error.message});}
      if(!shouldStop())onUpdate(snapshot());
    }
  }
  await Promise.all([worker(),worker()]);return snapshot();
}
