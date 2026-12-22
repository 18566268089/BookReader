import {chapterHash,prepareLibrary,mergeLibrary} from './lan-library.mjs';
import {filterDeleted,combineDeletes} from './deletions.mjs';

const encode=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true});
const BLOCK=480*1024,FORMAT='shiye-cloud-v1',ITER=600000;
const random=n=>crypto.getRandomValues(new Uint8Array(n));
function base64(data){
  let s='';
  for(let i=0;i<data.length;i+=8192)s+=String.fromCharCode(...data.subarray(i,i+8192));
  return btoa(s);
}
const bytes=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
function check(ok){if(!ok)throw Error('云备份损坏或版本不兼容，已停止同步');}
async function context(passphrase,salt=base64(random(16))){
  check(bytes(salt).length===16);
  if(!passphrase)throw Error('请填写加密口令');
  const material=await crypto.subtle.importKey('raw',encode.encode(passphrase),'PBKDF2',false,['deriveKey']);
  const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:bytes(salt),iterations:ITER,hash:'SHA-256'},material,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const params=(id,iv)=>({name:'AES-GCM',iv,additionalData:encode.encode(FORMAT+'/'+id)});
  return {salt,async seal(id,data){
    const iv=random(12);
    const cipher=await crypto.subtle.encrypt(params(id,iv),key,data);
    return JSON.stringify({format:FORMAT,iter:ITER,salt,iv:base64(iv),cipher:base64(new Uint8Array(cipher))});
  },async open(id,body){
    const obj=JSON.parse(body);
    check(obj.format===FORMAT&&obj.iter===ITER&&obj.salt===salt);
    try{return new Uint8Array(await crypto.subtle.decrypt(params(id,bytes(obj.iv)),key,bytes(obj.cipher)));}
    catch{throw Error('解密失败，请核对口令或恢复其他快照');}
  }};
}

// Parts are immutable. The single conditional index write publishes the entire generation.
async function upload(api,ctx,data,progress,previous){
  if(data.length>256*1024*1024)throw Error('单本书或清单超过 256 MiB，无法备份');
  const parts=[],hashes=[];
  const known=new Map(previous?.salt===ctx.salt?previous.hashes?.map((h,i)=>[h,previous.parts[i]]):[]);
  for(let at=0;at<data.length;at+=BLOCK){
    const chunk=data.subarray(at,at+BLOCK);
    const hash=base64(new Uint8Array(await crypto.subtle.digest('SHA-256',chunk)));
    hashes.push(hash);
    if(known.has(hash)){parts.push(known.get(hash));continue;}
    const path='objects/'+crypto.randomUUID()+'.json';
    progress?.('正在上传分块 '+(parts.length+1)+' / '+Math.ceil(data.length/BLOCK));
    await api.put(path,await ctx.seal(path,chunk));
    parts.push(path);known.set(hash,path);
  }
  return {parts,hashes,size:data.length,salt:ctx.salt};
}
async function download(api,ctx,ref){
  check(ref.salt===ctx.salt&&Number.isSafeInteger(ref.size)&&ref.size>0&&ref.size<=256*1024*1024&&
    Array.isArray(ref.parts)&&ref.parts.length===Math.ceil(ref.size/BLOCK));
  const data=new Uint8Array(ref.size);
  for(const [i,path] of ref.parts.entries()){
    check(/^objects\/[a-f0-9-]{36}\.json$/.test(path));
    const file=await api.get(path);if(!file)throw Error('云端缺少正文或清单分块，请检查备份');
    const chunk=await ctx.open(path,file.body);
    check(chunk.length===Math.min(BLOCK,ref.size-i*BLOCK));data.set(chunk,i*BLOCK);
  }
  return JSON.parse(decode.decode(data));
}
async function readIndex(api,file,opts){
  const header=JSON.parse(file.body);
  check(header.format===FORMAT&&header.iter===ITER&&typeof header.salt==='string');
  const ctx=await context(opts.passphrase,header.salt);
  const root=JSON.parse(decode.decode(await ctx.open('index',file.body)));
  const data=root.parts?await download(api,ctx,root):root;
  check(data.version===1&&Array.isArray(data.books)&&data.books.length<=1000&&Array.isArray(data.bookSources));
  return {ctx,data};
}
async function writeIndex(api,ctx,data,opts){
  const content=encode.encode(JSON.stringify(data));
  const root=content.length<=BLOCK?content:encode.encode(JSON.stringify(await upload(api,ctx,content,opts.progress)));
  return ctx.seal('index',root);
}
function attachChapters(book,chapters){
  if(book.sourceUrl){
    // A newer directory can reference an older cache. Match text by URL, never by index.
    const cached=new Map(chapters.map(c=>[c.url,c]));
    chapters=book.chapters.map(c=>({...c,text:cached.get(c.url)?.text||''}));
  }
  const full={...book,chapters};delete full.cloudHash;delete full.cloudBody;
  if(book.sourceUrl&&chapters.some(c=>!c.text))full.online=true;
  return full;
}
export async function downloadBook(api,book,opts,ctx){
  if(!book.cloudBody)throw Error('此书仅备份了阅读记录，请在原设备开启正文备份或重新导入原书');
  ctx??=await context(opts.passphrase,book.cloudBody.salt);
  const chapters=await download(api,ctx,book.cloudBody);
  check(Array.isArray(chapters)&&await chapterHash(chapters)===book.cloudBody.hash);
  return attachChapters(book,chapters);
}
function validManifest(data,validate){
  for(const b of data.books){
    if(!b.sourceUrl)check(/^[a-f0-9]{64}$/.test(b.cloudHash));
    if(b.cloudBody)check(/^[a-f0-9]{64}$/.test(b.cloudBody.hash)&&(!b.cloudHash||b.cloudHash===b.cloudBody.hash));
  }
  return validate(data);
}
async function materialize(api,ctx,data,opts,validate,all=false,local=[]){
  const books=[];
  for(const b of validManifest(data,validate).books){
    if(b.cloudBody&&(all||b.sourceUrl&&opts.includeCache)){
      const match=local.find(x=>x.hash===b.cloudBody.hash&&!x.meta.cloudHash);
      if(match){
        books.push(attachChapters(b,match.chapters));
      }else books.push(await downloadBook(api,b,opts,ctx));
    }else if(all&&local.some(x=>!x.meta.cloudHash&&(b.sourceUrl?x.meta.sourceUrl===b.sourceUrl:x.hash===b.cloudHash))){
      const match=local.find(x=>!x.meta.cloudHash&&(b.sourceUrl?x.meta.sourceUrl===b.sourceUrl:x.hash===b.cloudHash));
      books.push(attachChapters(b,match.chapters));
    }else if(b.sourceUrl){
      // A remote directory with no downloaded text must remain readable online.
      const online={...b,online:true};delete online.cloudBody;books.push(online);
    }else books.push(b);
  }
  return validate({...data,books});
}
function weekId(now){
  const d=new Date(now);d.setUTCHours(0,0,0,0);d.setUTCDate(d.getUTCDate()+4-(d.getUTCDay()||7));
  const year=d.getUTCFullYear(),week=Math.ceil(((d-Date.UTC(year,0,1))/86400000+1)/7);
  return year+'-W'+String(week).padStart(2,'0');
}
export const snapshotPattern=/^snapshots\/[0-9]{4}-W[0-9]{2}(-[0-9]{13})?\.json$/;
async function snapshot(api,body,important=false){
  const now=Date.now(),path='snapshots/'+weekId(now)+(important?'-'+now:'')+'.json';
  if(!await api.get(path))await api.put(path,body);
  const files=(await api.list()).filter(f=>snapshotPattern.test(f.path)).sort((a,b)=>b.path.localeCompare(a.path));
  for(const old of files.slice(5))await api.remove(old.path,old.sha);
}
export async function restoreSnapshot(api,path,opts,validate){
  check(snapshotPattern.test(path));
  const file=await api.get(path);if(!file)throw Error('快照已不存在');
  const {ctx,data}=await readIndex(api,file,opts);
  return materialize(api,ctx,data,opts,validate,true,opts.original?(await prepareLibrary(opts.original)).entries:[]);
}
const key=b=>b.sourceUrl||b.cloudHash;
const empty=data=>!data.books.some(b=>!b.demo||b.notes.length||b.bookmarks.length||b.lastReadAt||b.favorite)&&!data.bookSources.length;
async function project(api,ctx,data,previous,opts){
  const books=[],old=new Map(previous.books.map(b=>[key(b),b]));
  for(const {meta,chapters,hash} of (await prepareLibrary(data)).entries){
    const ref=old.get(meta.sourceUrl||hash)?.cloudBody;
    const b={...meta,chapters:chapters.map(c=>({title:c.title,...(c.url?{url:c.url}:{}),text:''}))};
    delete b.cloudBody;
    if(!meta.sourceUrl)b.cloudHash=hash;
    const include=meta.sourceUrl?opts.includeCache:opts.includeBooks;
    if(include&&!meta.cloudHash&&chapters.some(c=>c.text)&&ref?.hash!==hash){
      b.cloudBody={...await upload(api,ctx,encode.encode(JSON.stringify(chapters)),opts.progress,ref),hash};
    }else if(ref)b.cloudBody=ref;
    if(meta.sourceUrl&&!meta.online&&!b.cloudBody)b.online=true;
    books.push(b);
  }
  return {version:1,books,bookSources:data.bookSources,deleted:data.deleted||{}};
}
function comparable(data){
  const canonical=value=>JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  return canonical({...data,books:data.books.map(({id,bookSourceId,...b})=>b).sort((a,b)=>key(a).localeCompare(key(b))),
    bookSources:data.bookSources.map(({id,...s})=>s).sort((a,b)=>a.url.localeCompare(b.url))});
}
export async function syncCloud(api,local,opts,validate){
  const mode=opts.mode||'merge',force=mode==='push';
  let initialSha;
  for(let attempt=0;attempt<3;attempt++){
    opts.progress?.('正在检查云端版本…');
    const file=await api.get('index.json',attempt?null:opts.etag);
    if(file?.unchanged)return null;
    if(file?.body===undefined&&file)throw Error('无法读取云端主文件');
    if(!file&&mode==='pull')throw Error('云端尚无备份');
    if(force&&attempt&&initialSha!==file?.sha)throw Error('云端版本已变化，请重新确认覆盖');
    initialSha=file?.sha;
    const {ctx,data}=file?await readIndex(api,file,opts):{ctx:await context(opts.passphrase),data:{version:1,books:[],bookSources:[],deleted:{}}};
    if(file&&force&&empty(local)&&!empty(data))throw Error('本机书库为空，已阻止覆盖云端');
    const prepared=await prepareLibrary(local);
    const remote=await materialize(api,ctx,data,opts,validate,mode==='pull',prepared.entries);
    if(mode==='pull')return remote;
    const deleted=combineDeletes(local.deleted,force?{}:remote.deleted);
    const merged=force?local:mergeLibrary(prepared,await prepareLibrary(remote));
    const filtered=validate(await filterDeleted(merged,deleted));
    // A device opting out keeps its local copies but must not resurrect another device's deletions.
    const result=opts.deletes===false?validate(merged):filtered;
    const index=await project(api,ctx,filtered,data,opts);
    if(file&&comparable(data)===comparable(index)){
      if(opts.weekly)await snapshot(api,file.body);
      opts.onVersion?.(file.etag);return result;
    }
    if(!file&&empty(local))return null;
    const prior=new Set(data.books.map(key)),retained=index.books.filter(b=>prior.has(key(b))).length;
    const records=d=>d.books.reduce((n,b)=>n+b.notes.length+b.bookmarks.length+Number(b.favorite),d.bookSources.length);
    const important=file&&(force||retained<prior.size*.8||records(index)<records(data)*.8);
    if(important)await snapshot(api,file.body,true);
    const body=await writeIndex(api,ctx,index,opts);
    opts.guard?.();
    try{await api.put('index.json',body,file?.sha);}
    catch(err){if(err.conflict&&attempt<2)continue;throw err;}
    if(opts.weekly)await snapshot(api,body);
    opts.onVersion?.(null);
    return result;
  }
}
