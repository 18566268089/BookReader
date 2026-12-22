import {chapterHash} from './lan-library.mjs';
import {safeHttpUrl} from './core.mjs';

export async function bookKey(book){
  return book.sourceUrl?'url:'+safeHttpUrl(book.sourceUrl):'text:'+(book.cloudHash||await chapterHash(book.chapters));
}
export function combineDeletes(...sets){
  const deleted=Object.create(null);
  for(const set of sets)for(const [key,time] of Object.entries(set||{})){
    if(!/^(book|note|bookmark|favorite|source):/.test(key)||!Number.isSafeInteger(time)||time<1||time>Date.now()+86400000)throw Error('删除记录无效');
    if(time>Date.now()-30*86400000)deleted[key]=Math.max(time,deleted[key]||0);
  }
  return deleted;
}
export async function filterDeleted(data,deleted){
  const keep=(key,at)=>!deleted[key]||Number(at)>deleted[key];
  const books=[];
  for(const book of data.books){
    const key=await bookKey(book);
    if(!keep('book:'+key,book.createdAt))continue;
    books.push({...book,favorite:book.favorite&&keep('favorite:'+key,book.favoriteAt),
      notes:book.notes.filter(n=>keep('note:'+n.id,n.createdAt)),
      bookmarks:book.bookmarks.filter(n=>keep('bookmark:'+n.id,n.createdAt))});
  }
  return {...data,books,bookSources:data.bookSources.filter(s=>keep('source:'+s.url,s.updatedAt)),deleted};
}
