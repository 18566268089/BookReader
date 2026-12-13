// Merge downloaded chapters without moving the reader to a different chapter.
export function mergeDownloadedBook(existing,catalog,completed){
  const chapters=new Map();
  for(const chapter of existing.chapters)if(chapter.url)chapters.set(chapter.url,chapter);
  for(const chapter of completed)chapters.set(chapter.url,chapter);
  const ordered=[];
  for(const item of catalog.chapters){const chapter=chapters.get(item.url);if(chapter){ordered.push(chapter);chapters.delete(item.url);}}
  // Preserve cached chapters even if a refreshed catalog no longer lists them.
  ordered.push(...chapters.values());
  if(!ordered.length)return existing;
  const indexByUrl=new Map(ordered.map((c,i)=>[c.url,i]));
  const remap=index=>{
    const url=existing.chapters[index]?.url;
    return indexByUrl.has(url)?indexByUrl.get(url):Math.min(Math.max(0,index||0),ordered.length-1);
  };
  return {...existing,chapters:ordered,position:{...existing.position,chapter:remap(existing.position.chapter)},
    bookmarks:(existing.bookmarks||[]).map(m=>({...m,chapter:remap(m.chapter)})),
    notes:(existing.notes||[]).map(n=>({...n,chapter:remap(n.chapter)})),updatedAt:Date.now()};
}

export function selectedDownloadChapters(draft){return draft?.catalog?.chapters.slice(draft.range.start-1,draft.range.end)||[];}
export function downloadSummary(draft){
  const selected=selectedDownloadChapters(draft),urls=new Set(selected.map(c=>c.url));
  const completed=new Set((draft?.completed||[]).filter(c=>urls.has(c.url)).map(c=>c.url)).size;
  return {total:selected.length,completed,failed:(draft?.failed||[]).length,percent:selected.length?Math.round(completed/selected.length*100):0};
}
