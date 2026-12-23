const dbPromise=new Promise((resolve,reject)=>{
  const req=indexedDB.open('bookreader',1);
  req.onupgradeneeded=()=>{const db=req.result;db.createObjectStore('books',{keyPath:'id'});db.createObjectStore('meta');};
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
});
async function run(store,mode,action){
  const db=await dbPromise;
  return new Promise((resolve,reject)=>{const track=store==='books'&&mode==='readwrite';const tx=db.transaction(track?['books','meta']:store,mode);if(track)tx.objectStore('meta').put(Date.now(),'libraryRevision');const req=action(tx.objectStore(store));let result;req.onsuccess=()=>{result=req.result;};tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error||req.error||new Error('数据库写入失败'));tx.onabort=()=>reject(tx.error||new Error('保存被中断'));});
}
export const storage={
  all:()=>run('books','readonly',s=>s.getAll()),
  save:book=>run('books','readwrite',s=>s.put(book)),
  remove:id=>run('books','readwrite',s=>s.delete(id)),
  get:key=>run('meta','readonly',s=>s.get(key)),
  set:(key,value)=>run('meta','readwrite',s=>{if(key==='bookSources'||key==='deleted')s.put(Date.now(),'libraryRevision');return s.put(value,key);}),
  async syncLibrary({books,bookSources,deleted,remove=[],clearDraft=false,preferences}){
    const db=await dbPromise;
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['books','meta'],'readwrite');
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('同步写入失败'));
      try{
        if(deleted)tx.objectStore('meta').put(deleted,'deleted');
        if(preferences){
          tx.objectStore('meta').put(preferences.settings,'settings');
          tx.objectStore('meta').put(preferences.minutes,'minutes');
        }
        if(clearDraft)tx.objectStore('meta').delete('draft');
        tx.objectStore('meta').put(Date.now(),'libraryRevision');
        for(const id of remove)tx.objectStore('books').delete(id);
        for(const book of books)tx.objectStore('books').put(book);
        tx.objectStore('meta').put(bookSources,'bookSources');
      }catch(err){tx.abort();reject(err);}
    });
  },
  async merge(books){const db=await dbPromise;return new Promise((resolve,reject)=>{const tx=db.transaction('books','readwrite');for(const b of books)tx.objectStore('books').put(b);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
};
