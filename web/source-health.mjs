import {searchBookSources} from './book-sources.mjs';
import {legadoCatalog,legadoChapter} from './legado.mjs';
import {getCatalog,getChapter} from './scraper.mjs';
import {chapterNumber} from './core.mjs';

export const stages=['搜索','目录','正文'];
export const cleanTitle=text=>String(text||'').normalize('NFKC').replace(/[\s《》【】·，。:、！？,.!?\-]/gu,'').toLowerCase();
export function orderedSources(list,health,auto){
  if(!auto)return list;
  const rank=s=>{
    const h=health[s.id];
    return !h||h.url!==s.url?1:h.ok?0:h.hard?3:2;
  };
  return [...list].sort((a,b)=>rank(a)-rank(b)||(rank(a)===0?health[a.id].ms-health[b.id].ms:0));
}

export const catalogFor=(fetch,book,s)=>s.legado?legadoCatalog(fetch,book,s):getCatalog(fetch,book.url,s.selectors.catalog);
export const chapterFor=(fetch,c,s,title)=>s.legado?legadoChapter(fetch,c,s.legado.ruleContent,title):getChapter(fetch,c,s.selectors.content);
export function readable(chapter){
  const text=chapter.text?.trim();
  if(!text||text.replace(/\s/g,'').length<20||text.length<500&&/请先登录|请登录后|购买本章|订阅本章|验证码|访问验证|章节不存在|订阅后阅读/.test(text))
    throw Error('正文过短、受限或为空');
  return chapter;
}

export async function probeSource(source,query,fetchPage,progress=()=>{},cancelled=()=>false){
  const start=Date.now(),result={url:source.url,query,stage:0,ok:false,hard:false};
  const check=()=>{if(cancelled())throw Error('检测已停止');};
  const fetch=async(...args)=>{check();const response=await fetchPage(...args);check();return response;};
  try{
    progress(0);
    const {results,statuses}=await searchBookSources([{...source,enabled:true}],query,{fetchPage:fetch,shouldStop:cancelled});
    check();
    if(statuses[0]?.state==='error')throw Error(statuses[0].message);
    const book=results.find(b=>cleanTitle(b.title)===cleanTitle(query))||results[0];
    if(!book)return {...result,message:'未搜到样书，换个书名再试',at:Date.now(),ms:Date.now()-start};
    result.title=book.title;progress(++result.stage);
    const catalog=await catalogFor(fetch,book,source);
    result.count=catalog.chapters.length;
    const chapter=catalog.chapters.find(c=>c.url&&!/^(?:公告|请假|上架感言|作品相关)/.test(c.title))||catalog.chapters[0];
    if(!chapter?.url)throw Error('目录没有可读章节');
    progress(++result.stage);
    const loaded=readable(await chapterFor(fetch,chapter,source,catalog.title));
    result.stage=3;result.ok=true;result.message=chapter.title.slice(0,60)+' · '+loaded.text.length+' 字';
  }catch(error){
    check();
    result.message=String(error.message).slice(0,150);
    // Only clear breakage counts. No match, authentication, throttling and network outages don't.
    result.hard=/HTTP\s*(404|410)\b|目录规则未匹配|正文规则未取得|正文清理后为空|规则未取得有效链接|目录没有可读章节|选择器无效|未识别到章节|未找到章节链接/.test(result.message);
  }
  return {...result,at:Date.now(),ms:Date.now()-start};
}

export function recordCheck(old,current){
  const prior=old?.url===current.url?old:null;
  return {...current,failures:current.hard?(prior?.failures||0)+1:0};
}
export async function runChecks(sources,check,stopped){
  let cursor=0;
  async function worker(){while(cursor<sources.length&&!stopped())await check(sources[cursor++]);}
  await Promise.all([worker(),worker()]);
}

// Preserve the original directory and its URLs as sync identities. Ambiguous matches stay on the original.
export function chapterMap(original,other){
  const titles=new Map(),numbers=new Map();
  function put(map,key,c){if(key!==null&&key!=='')map.set(key,map.has(key)?null:c);}
  for(const c of other){
    put(titles,cleanTitle(c.title),c);
    put(numbers,chapterNumber(c.title),c);
  }
  return original.map(c=>titles.get(cleanTitle(c.title))||numbers.get(chapterNumber(c.title))||null);
}
