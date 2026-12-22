import {safeHttpUrl} from './core.mjs';
import {normalizeBookSource} from './book-sources.mjs';

export async function chapterHash(chapters){
  const bytes=new TextEncoder().encode(JSON.stringify(chapters));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}

// Keep the device's own book IDs so existing local tasks and links still work.
export async function prepareLibrary({books,bookSources}){
  const entries=[];
  for(const {chapters,...meta} of books)entries.push({meta,chapters,hash:meta.cloudHash||await chapterHash(chapters)});
  return {entries,bookSources};
}
const identity=({meta,hash})=>meta.sourceUrl?'url:'+safeHttpUrl(meta.sourceUrl):'text:'+hash;
const time=n=>Number.isSafeInteger(n)&&n>0?n:0;
function combine(left,right){
  const a=left.meta,b=right.meta;
  let chapters=a.cloudHash&&!b.cloudHash?right.chapters:left.chapters;
  const byUrl=a.sourceUrl&&left.hash!==right.hash;
  const indices=new Map();
  if(byUrl){
    // Prefer a full online directory to a partially downloaded range.
    const rank=x=>[+!!x.meta.online,x.chapters.length,time(x.meta.updatedAt)];
    const l=rank(left),r=rank(right);
    const newer=(r[0]-l[0]||r[1]-l[1]||r[2]-l[2]||right.hash.localeCompare(left.hash))>0;
    const primary=newer?right:left,extra=newer?left:right;
    chapters=[];
    for(const c of [...primary.chapters,...extra.chapters]){
      if(!c.url)throw Error('在线章节缺少网址，无法合并');
      const i=indices.get(c.url);
      if(i===undefined){indices.set(c.url,chapters.length);chapters.push(c);}
      else if(!chapters[i].text&&c.text)chapters[i]={...chapters[i],text:c.text};
    }
  }
  const remap=(entry,p)=>({...p,chapter:byUrl?indices.get(entry.chapters[p.chapter].url):p.chapter});
  const union=key=>{
    const items=new Map();
    for(const entry of [left,right])for(const item of entry.meta[key])if(!items.has(item.id))items.set(item.id,remap(entry,item));
    return [...items.values()].sort((a,b)=>time(a.createdAt)-time(b.createdAt)||a.id.localeCompare(b.id));
  };
  const last=time(b.lastReadAt)>time(a.lastReadAt)?right:left;
  const meta={...a,createdAt:Math.max(time(a.createdAt),time(b.createdAt)),position:remap(last,last.meta.position),lastReadAt:time(last.meta.lastReadAt),
    favorite:a.favorite||b.favorite,favoriteAt:Math.max(time(a.favoriteAt),time(b.favoriteAt)),bookmarks:union('bookmarks'),notes:union('notes'),
    updatedAt:Math.max(time(a.updatedAt),time(b.updatedAt))};
  // A reading update must not undo a later explicit bookshelf toggle.
  if(time(b.shelfChangedAt)>time(a.shelfChangedAt)||
     (time(b.shelfChangedAt)===time(a.shelfChangedAt)&&b.offShelf&&!a.offShelf)){
    meta.shelfChangedAt=b.shelfChangedAt;
    meta.offShelf=!!b.offShelf;
  }
  if(!b.cloudHash){delete meta.cloudHash;delete meta.cloudBody;}
  else if(a.cloudHash&&b.cloudBody)meta.cloudBody=b.cloudBody;
  if(b.online&&!a.online){meta.online=true;meta.onlineSelectors=b.onlineSelectors;}
  return {meta,chapters,hash:byUrl?null:left.hash};
}

export function mergeLibrary(local,remote){
  const entries=new Map(local.entries.map(x=>[identity(x),x]));
  // Preserve any duplicate copies that already exist locally.
  const originals=new Map(local.entries.map(x=>[x.meta.id,x]));
  const sourceIds=new Map(),sources=local.bookSources.map(normalizeBookSource);
  for(const raw of remote.bookSources){
    const source=normalizeBookSource(raw);
    const at=sources.findIndex(s=>s.id===source.id||s.url===source.url);
    if(at<0){sources.push(source);continue;}
    const current=sources[at];sourceIds.set(source.id,current.id);
    if(time(source.updatedAt)>time(current.updatedAt))sources[at]={...source,id:current.id};
  }
  for(const item of remote.entries){
    const key=identity(item),existing=entries.get(key);
    if(item.meta.sourceUrl)for(const chapter of item.chapters)if(chapter.url)safeHttpUrl(chapter.url);
    const combined=existing?combine(existing,item):item;
    const meta={...combined.meta};
    if(!existing){
      if(originals.has(meta.id))throw Error('同一书籍编号对应了不同版本，请检查书库');
      if(sourceIds.has(meta.bookSourceId))meta.bookSourceId=sourceIds.get(meta.bookSourceId);
    }
    const entry={...combined,meta};
    entries.set(key,entry);originals.set(meta.id,entry);
  }
  const books=Array.from(originals.values(),({meta,chapters})=>({...meta,chapters}));
  return {version:1,books,bookSources:sources};
}
