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
  doc.querySelectorAll('script,style,iframe,noscript,nav,header,footer').forEach(n=>n.remove());
  // Search forms may live in a header, so inspect the original document separately.
  const forms=new DOMParser().parseFromString(html,'text/html').querySelectorAll('form');
  let form=null,postOnly=false;
  for(const item of forms){
    const query=[...item.querySelectorAll('input[name]')].find(n=>n.name&&(/^(?:searchkey|keyword|keywords|key|q|s|wd|search|query|searchword|searchtxt|bookname|search_key)$/i.test(n.name)||n.type==='search'));
    if(!query)continue;
    let action;try{action=safeHttpUrl(item.getAttribute('action')||base,base);}catch{continue;}
    const candidate={action,method:item.getAttribute('method')||'get',queryName:query.name,
      fields:[...item.querySelectorAll('input[type=hidden][name]')].map(n=>[n.name,n.value])};
    if(candidate.method.toLowerCase()==='get'){form=candidate;break;}postOnly=true;
  }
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
  return {results:detail?[detail,...results.filter(r=>r.url!==detail.url)]:results,form,postOnly,searchPageUrl};
}
export async function searchBookSources(sources,keyword,{fetchPage,parsePage=parseSourcePage,onUpdate=()=>{},shouldStop=()=>false}={}){
  const enabled=sources.filter(s=>s.enabled),groups=new Map(),statuses=new Map();let cursor=0;
  const snapshot=()=>({results:enabled.flatMap(s=>groups.get(s.id)||[]),statuses:enabled.map(s=>({sourceId:s.id,sourceName:s.name,...statuses.get(s.id)}))});
  async function worker(){
    while(cursor<enabled.length&&!shouldStop()){
      const source=enabled[cursor++];statuses.set(source.id,{state:'searching'});
      if(!shouldStop())onUpdate(snapshot());
      try{
        let target=sourceSearchUrl(source,keyword);
        if(!target){
          const home=await fetchPage(source.url);if(shouldStop())return;
          let base=home.url||source.url,parsed=parsePage(home.html,base,source,keyword);
          target=sourceSearchUrl({...source,url:base},keyword,parsed.form);
          if(!target&&parsed.searchPageUrl){
            const entry=safeHttpUrl(parsed.searchPageUrl,base);
            if(new URL(entry).origin!==new URL(base).origin)throw new Error('搜索入口不在书源网站内');
            const search=await fetchPage(entry);if(shouldStop())return;
            base=search.url||entry;parsed=parsePage(search.html,base,source,keyword);
            target=sourceSearchUrl({...source,url:base},keyword,parsed.form);
          }
          if(!target){
            groups.set(source.id,parsed.results);
            statuses.set(source.id,{state:'done',message:parsed.results.length?'已匹配书源页面中的书籍':parsed.postOnly?'网站仅提供 POST 搜索，请配置可用的 GET 搜索链接':'未找到匹配书籍或可识别的搜索入口，可填写搜索链接'});
            if(!shouldStop())onUpdate(snapshot());continue;
          }
        }
        const response=await fetchPage(target);if(shouldStop())return;
        const parsed=parsePage(response.html,response.url||target,source,keyword);
        const empty=/^(?:www\.)?sudugu\.cc$/i.test(new URL(source.url).hostname)?'未找到结果，请输入完整书名；速读谷不支持模糊搜索':'未找到匹配书籍；如网站有结果，请设置结果 CSS 选择器';
        groups.set(source.id,parsed.results);statuses.set(source.id,{state:'done',message:parsed.results.length?`找到 ${parsed.results.length} 本书`:empty});
      }catch(error){statuses.set(source.id,{state:'error',message:error.message});}
      if(!shouldStop())onUpdate(snapshot());
    }
  }
  await Promise.all([worker(),worker()]);return snapshot();
}
