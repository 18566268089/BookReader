import {escapeHtml as e,safeHttpUrl} from './core.mjs';
import {searchBookSources} from './book-sources.mjs';
import {chapterMap,cleanTitle,catalogFor,chapterFor,readable} from './source-health.mjs';
import {btn} from './ui.mjs';

const known=author=>author&&!/^(?:佚名|未知作者|未知|作者待目录解析)$/.test(author);
export async function matchSource(book,source,fetchPage){
  const {results,statuses}=await searchBookSources([source],book.title,{fetchPage});
  if(statuses[0]?.state==='error')throw Error(statuses[0].message);
  const candidates=results.filter(hit=>cleanTitle(hit.title)===cleanTitle(book.title)&&hit.url!==book.sourceUrl);
  const sameAuthor=hit=>known(book.author)&&known(hit.author)&&cleanTitle(hit.author)===cleanTitle(book.author);
  const hit=candidates.find(sameAuthor)||candidates.find(h=>!known(h.author)||!known(book.author));
  if(!hit)throw Error('未找到同名同作者的其他版本');
  const catalog=await catalogFor(fetchPage,hit,source);
  if(known(book.author)&&known(catalog.author)&&!sameAuthor(catalog))throw Error('作者不一致，已保留原书源');
  const mapping=chapterMap(book.chapters,catalog.chapters);
  const current=mapping[book.position.chapter];
  if(!current)throw Error('新目录未匹配到当前章节，已保留原书源');
  const loaded=readable(await chapterFor(fetchPage,current,source,book.title));
  const links=Object.fromEntries(mapping.flatMap((c,i)=>c?[[book.chapters[i].url,c.url]]:[]));
  return {text:loaded.text,preferredSource:{name:source.name,url:source.url,links}};
}

export async function readPreferred(book,chapter,sources,fetchPage,original){
  const choice=book.preferredSource;
  const source=choice&&sources.find(s=>s.enabled&&s.url===choice.url);
  const url=choice?.links?.[chapter.url];
  if(source&&url){
    try{
      if(new URL(safeHttpUrl(url)).origin!==new URL(source.url).origin)throw Error('书源地址不匹配');
      const loaded=readable(await chapterFor(fetchPage,{...chapter,url},source,book.title));
      return {...chapter,text:loaded.text};
    }catch{/* Fall back to the canonical chapter without changing its identity. */}
  }
  return original();
}

export function sourceSwitch({current,bookstore,fetchPage,original,showDialog,commit}){
  function open(){
    const book=current();
    if(!book?.online)return;
    const old=bookstore.sources.find(s=>s.id===book.bookSourceId);
    const alternatives=bookstore.ordered.filter(s=>s.enabled&&s.id!==book.bookSourceId&&s.url!==book.preferredSource?.url);
    showDialog('切换书源',`<section id="switch-panel"><strong>${e(book.title)}</strong>
      <p>当前 · ${e(book.preferredSource?.name||old?.name||'原书源')}</p>
      <p class="help">点选书源后自动匹配同名书和当前章节。保留原目录与阅读记录，未缓存章节优先从新书源读取。</p>
      <div class="switch-list">${book.preferredSource?btn('switch-to','恢复原书源','history'):''}
      ${alternatives.map(s=>btn('switch-to',e(s.name),'sync','secondary',`data-id="${e(s.id)}"`)).join('')}</div>
      <p id="switch-status" role="status">${!alternatives.length&&!book.preferredSource?'请先到书城启用其他书源。':''}</p></section>`);
  }
  async function select(button){
    const book=current(),panel=button.closest('#switch-panel'),status=panel.querySelector('#switch-status');
    const active=()=>panel.isConnected&&panel.closest('dialog').open&&book===current();
    if(!active()||panel.dataset.busy)return;
    panel.dataset.busy='1';
    const index=book.position.chapter;
    status.textContent='正在匹配目录并验证正文…';
    panel.querySelectorAll('button').forEach(b=>b.disabled=true);
    try{
      const fetch=async(...args)=>{if(!active())throw Error('已取消');return fetchPage(...args);};
      const source=bookstore.sources.find(s=>s.id===button.dataset.id);
      const result=source?await matchSource(book,source,fetch):
        {preferredSource:null,text:(await original(book.chapters[index],book.onlineSelectors?.content||'',book)).text};
      if(!result.text?.trim())throw Error('未获取到正文');
      if(active()&&index===book.position.chapter)await commit(book,index,result);
    }catch(err){if(active())status.textContent=err.message;}
    finally{delete panel.dataset.busy;panel.querySelectorAll('button').forEach(b=>b.disabled=false);}
  }
  return {'switch-source':open,'switch-to':select};
}
