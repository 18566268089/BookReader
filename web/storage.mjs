const dbPromise=new Promise((resolve,reject)=>{
  const req=indexedDB.open('bookreader',1);
  req.onupgradeneeded=()=>{const db=req.result;db.createObjectStore('books',{keyPath:'id'});db.createObjectStore('meta');};
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
});
async function run(store,mode,action){
  const db=await dbPromise;
  return new Promise((resolve,reject)=>{const tx=db.transaction(store,mode);const req=action(tx.objectStore(store));let result;req.onsuccess=()=>{result=req.result;};tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error||req.error||new Error('数据库写入失败'));tx.onabort=()=>reject(tx.error||new Error('保存被中断'));});
}
export const storage={
  all:()=>run('books','readonly',s=>s.getAll()),
  save:book=>run('books','readwrite',s=>s.put(book)),
  remove:id=>run('books','readwrite',s=>s.delete(id)),
  get:key=>run('meta','readonly',s=>s.get(key)),
  set:(key,value)=>run('meta','readwrite',s=>s.put(value,key)),
  async merge(books){const db=await dbPromise;return new Promise((resolve,reject)=>{const tx=db.transaction('books','readwrite');for(const b of books)tx.objectStore('books').put(b);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
};
