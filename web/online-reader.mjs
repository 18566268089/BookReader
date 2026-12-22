import {uid} from './core.mjs';
import {mergeDownloadedBook} from './download-library.mjs';

export const isChapterLoaded=chapter=>!!chapter?.text?.trim();
export function onlineBookFromCatalog(catalog,existing,selectors={}){
  const base=existing||{id:uid(),title:catalog.title,author:catalog.author,sourceUrl:catalog.sourceUrl,
    chapters:[],position:{chapter:0,ratio:0},bookmarks:[],notes:[],favorite:false,createdAt:Date.now()};
  const cached=new Map(base.chapters.map(c=>[c.url,c]));
  const chapters=catalog.chapters.map(c=>({...c,text:cached.get(c.url)?.text||''}));
  return {...mergeDownloadedBook(base,catalog,chapters),online:true,
    onlineSelectors:{...selectors},sourceUrl:catalog.sourceUrl};
}
export function cachedBookForExport(book){
  const chapters=book.chapters.filter(isChapterLoaded);
  if(!chapters.length)throw new Error('尚无已加载的章节，请先打开章节阅读');
  return {...book,chapters};
}
export function createOnlineChapterLoader(fetchChapter){
  const pending=new Map();
  return async function load(book,index){
    const chapter=book.chapters[index];
    if(!chapter)throw new Error('章节不存在');
    if(isChapterLoaded(chapter))return chapter;
    if(!book.online||!chapter.url)throw new Error('本章没有可用的正文或在线地址');
    const key=`${book.id}\0${chapter.url}`;
    if(!pending.has(key)){
      const task=Promise.resolve().then(()=>fetchChapter(chapter,book.onlineSelectors?.content||'',book)).then(loaded=>{
        if(!isChapterLoaded(loaded))throw new Error('未获取到章节正文，请重试');
        const current=book.chapters.find(c=>c.url===chapter.url);
        if(current)Object.assign(current,{...loaded,url:chapter.url});
        return current||loaded;
      }).finally(()=>pending.delete(key));
      pending.set(key,task);
    }
    return pending.get(key);
  };
}
