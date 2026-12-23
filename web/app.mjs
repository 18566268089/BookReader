import {createChapterPrefetcher} from './chapter-prefetch.mjs';
import {sourceSwitch,readPreferred} from './source-switch.mjs';
import {createBookstore} from './bookstore.mjs';
import {legadoChapter} from './legado.mjs';
import {normalizeBookSource} from './book-sources.mjs';
import {onlineBookFromCatalog,createOnlineChapterLoader,isChapterLoaded,cachedBookForExport} from './online-reader.mjs';
import {ReaderPagination} from './reader-pagination.mjs';
import {readerClock,batteryDisplay} from './reader-status.mjs';
import {applyReaderControls} from './reader-controls.mjs';
import {readerTapAction,readerSwipeAction,readerVolumeAction} from './reader-gestures.mjs';
import {uid,escapeHtml as e,decodeText,parseTxt,makeBook,bookText,bookProgress,MAX_FILE,readingParagraphs} from './core.mjs';
import {readEpub,writeEpub} from './epub.mjs';
import {storage} from './storage.mjs';
import {fetchPage,saveFile,canNarrate,narrate,stopNarration,isFullscreen,setFullscreen,getReaderStatus} from './platform.mjs';
import {PRESET_URL,getCatalog,getChapter} from './scraper.mjs';
import {mergeDownloadedBook,downloadSummary,selectedDownloadChapters} from './download-library.mjs';
import {runDownloadQueue} from './download-queue.mjs';
import {TaskNotice} from './task-notice.mjs';
import {createBackgroundSync} from './background-sync.mjs';
import {cloudControls} from './cloud-controls.mjs';
import {bookKey,combineDeletes} from './deletions.mjs';
import {version} from './release.mjs';
import {createLanSync} from './lan-sync.mjs';

import {icon,btn,ib,row,brand,meter,cover,searchBox} from './ui.mjs';
const app=document.querySelector('#app'),dialog=document.querySelector('#dialog');
const defaults={fontSize:20,lineHeight:1.95,width:760,theme:'paper',font:'serif',mode:'scroll',brightness:100,ttsRate:1};
let books=[],settings={...defaults},page='library',filter='all',query='',sort='recent',active=null,saveTimer,toastTimer,readerReady=false;
let catalog=null,draft=null,lastFailure=null,jobBusy=false,jobStop=false,jobMessage='',onlineUrl=PRESET_URL,selectors={catalog:'',content:''},range={start:1,end:50},speaking=false,speechGeneration=0,searchTerm='';
let minutes=0,catalogBusy=false;
let jobPromise=null,publishChain=Promise.resolve(),lastBookWrite=0;
const taskNotice=new TaskNotice({onChange:()=>renderTaskbar()});
const current=()=>books.find(b=>b.id===active);
let deleted={};
async function recordDelete(key){
  if(!cloud.deletes)return;
  deleted=combineDeletes(deleted,{[key]:Date.now()});await storage.set('deleted',deleted);
}
const bookstore=createBookstore({recordDelete,storage,fetchPage,getCatalog,shell,heading,showDialog,closeDialog,toast,
  isVisible:()=>page==='store'&&!active,
  getBooks:()=>books,
  onImport:async(info,source,read)=>{
    const existing=books.find(b=>b.sourceUrl===info.sourceUrl);
    const rules=source.legado?.ruleContent;
    const online=onlineBookFromCatalog(info,existing,rules?{content:{legado:rules}}:source.selectors);
    online.bookSourceId=source.id;
    if(!existing){online.offShelf=false;online.shelfChangedAt=Date.now();}
    await persist(online);
    if(existing)Object.assign(existing,online);else books.push(online);
    if(read)await openBook(online.id);else toast('\u5df2\u52a0\u5165\u4e66\u5e93\uff0c\u6253\u5f00\u540e\u6309\u7ae0\u5728\u7ebf\u52a0\u8f7d');
  }
});
const background=createBackgroundSync({host:()=>window.BookReaderNative,hidden:()=>document.hidden,storage});
let savingOnHide=false,refreshAfterSync=false;
const syncIdle=()=>!bookstore.maintaining&&!jobBusy&&!jobPromise&&!dialog.open&&!savingOnHide&&
  (active?document.hidden&&background.available&&(readerReady||refreshAfterSync):
    page==='library'||page==='settings');
const sameData=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const snapshot=()=>structuredClone({version:1,books,bookSources:bookstore.sources,deleted});
async function applyLibrary(data,original,replace=false){
    if(!syncIdle()||!sameData(original.bookSources,bookstore.sources)||original.books.length!==books.length||
      books.some((b,i)=>!sameData(b,original.books[i])))throw Error('本地书库发生变化，请重新同步');
    const changed=data.books.filter((b,i)=>!sameData(b,books[i]));
    const ids=new Set(data.books.map(b=>b.id)),remove=books.filter(b=>!ids.has(b.id)).map(b=>b.id);
    const clearDraft=replace||remove.includes(draft?.bookId);
    if(!replace&&!remove.length&&!changed.length&&sameData(data.bookSources,bookstore.sources)&&sameData(data.deleted||deleted,deleted))return;
    app.inert=true;
    try{
      await storage.syncLibrary({books:changed,bookSources:data.bookSources,deleted:data.deleted,remove,clearDraft});
      if(clearDraft){draft=null;taskNotice.hide();}
      deleted=data.deleted||deleted;books=data.books;await bookstore.load();
      if(active&&document.hidden){
        clearTimeout(saveTimer);readerReady=false;refreshAfterSync=true;
      }else render();
    }finally{app.inert=false;}
}
const cloud=cloudControls({background,confirmChange,idle:()=>syncIdle()&&!lan.busy,library:snapshot,apply:applyLibrary,validate:validateBackup,toast});
const lan=createLanSync({background,
  idle:()=>syncIdle()&&!cloud.busy,atSettings:()=>page==='settings',showDialog,closeDialog,dialog,toast,validate:validateBackup,
  snapshot:()=>({...snapshot(),syncDeletes:cloud.deletes}),apply:applyLibrary
});
window.bookReaderSyncSignal=event=>background.signal(event,cloud,lan);
function toast(message){const el=document.querySelector('#toast');
  if(dialog.open)dialog.append(el);
  el.textContent=message;el.classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('visible'),4000);}
function showDialog(title,body,actions=''){stopSpeech();if(dialog.querySelector('#toast'))document.body.append(dialog.querySelector('#toast'));
  dialog.dataset.kind='';dialog.innerHTML=`<div class="row between dialog-head"><h2>${e(title)}</h2>${ib('close-dialog','关闭','close')}</div>${body}${actions?`<div class="dialog-actions">${actions}</div>`:''}`;if(!dialog.open)dialog.showModal();}
dialog.addEventListener('close',()=>{
  const notice=dialog.querySelector('#toast');
  if(notice)document.body.append(notice);
});
function closeDialog(){dialog.close();}
function confirmChange(title,detail,label){
  if(dialog.open)return Promise.resolve(false);
  return new Promise(resolve=>{
    showDialog(title,`<p>${e(detail)}</p>`,btn('close-dialog','取消')+btn('confirm-change',label,'check','danger'));
    dialog.returnValue='';
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='approved'),{once:true});
  });
}
async function persist(book){try{await storage.save(book);}catch(err){toast('保存失败：'+err.message);throw err;}}
let searching=false,importView='',pref='',notesTab='note',noteQuery='',selectedNote='';
const sections=[['library','我的书架','书架','shelf'],['store','书城','书城','store'],['online','导入书籍','导入','plus'],['notes','书摘与书签','书摘','note'],['settings','偏好设置','设置','gear']];
const sorts=[['recent','最近阅读','clock'],['added','添加时间','plus'],['title','书名排序','font']];
const navButton=(id,title,cls='primary',ico='plus')=>btn('nav',title,ico,cls,`data-page="${id}"`);
function shell(content){
  chapterPrefetch.stop();dialog.dataset.theme='';
  if(window.BookReaderNative&&isFullscreen())setFullscreen(false).catch(report);
  document.body.classList.remove('is-reading','is-immersive');
  app.innerHTML=`<div class="shell view-${page}">
    <aside class="sidebar">${brand}
      <nav aria-label="主导航">${sections.map(([id,title,short,ico])=>
        navButton(id,`<span class="desktop">${title}</span><span class="mobile">${short}</span>`,'nav-item'+(id===page?' active':''),ico)).join('')}</nav>
      <div class="side-status">${btn('shelf-sync',`<span class="grow" data-sync-label>${cloud.summary}</span>${icon('right')}`,'cloud','link-btn','data-pref="sync"')}</div>
    </aside>
    <main class="main">${content}</main></div>`;
  renderTaskbar();
}
function heading(title,action=''){
  return `<div class="row between page-heading"><h1>${title}</h1>${action}</div>`;
}
const shelfBooks=()=>books.filter(book=>!book.offShelf);
function readingStats(){
  const shelf=shelfBooks();
  return `${shelf.length} 本书 · ${shelf.reduce((n,b)=>n+b.chapters.length,0)} 个章节 · 累计阅读 ${Math.floor(minutes/60)} 小时 ${minutes%60} 分钟`;
}
function render(){if(active){renderReader();return;}if(page==='library')renderLibrary();else if(page==='store')bookstore.render();else if(page==='online')renderOnline();else if(page==='notes')renderNotes();else renderSettings();}
function libraryCards(){
  const shelf=shelfBooks();
  let list=shelf.filter(b=>(filter!=='favorites'||b.favorite)&&(filter!=='reading'||b.lastReadAt)&&(!query||`${b.title} ${b.author}`.toLowerCase().includes(query.toLowerCase())));
  list.sort((a,b)=>sort==='title'?a.title.localeCompare(b.title,'zh-CN'):sort==='added'?b.createdAt-a.createdAt:(b.lastReadAt||b.createdAt)-(a.lastReadAt||a.createdAt));
  if(!list.length)return `<div class="empty"><img src="./landscape.svg" alt=""><h2>${!shelf.length?'从第一本书开始':query?'没有找到这本书':filter==='favorites'?'还没有收藏':'还没有阅读记录'}</h2>
    <p>${!shelf.length?'导入本地文件，或去书城搜索喜欢的作品。':query?'试试其他书名或作者。':filter==='favorites'?'在书籍菜单中选择「加入收藏」。':'打开一本书，开始阅读。'}</p>
    ${navButton('online','导入书籍')}${navButton('store','去书城找书 →','link-btn',null)}</div>`;
  const compact=searching||!!query;
  return `${compact?`<p class="muted">找到 ${list.length} 本书</p>`:''}
    <div class="book-grid ${compact?'compact':''}">${list.map(b=>{
      const progress=bookProgress(b);
      const state=b.cloudHash?(b.cloudBody?'云端':'待导入'):b.lastReadAt?(progress>=100?'已读完':progress+'%'):'未读';
      const id=`data-id="${e(b.id)}"`;
      return `<article class="book-card">
        <button class="cover-button" data-action="read" ${id} aria-label="阅读 ${e(b.title)}">
          ${cover(b,books.indexOf(b))}
          <span class="caption"><strong>${b.favorite?icon('heart'):''}${e(b.title)}</strong>
          <small><span>${e(b.author||'佚名')}</span> · ${b.online?'在线 · ':''}${state}</small>
          ${compact?meter(progress):''}</span>
        </button>${ib('book-menu','书籍操作','more',id)}</article>`;
    }).join('')}</div>`;
}
function renderLibrary(){
  const recent=shelfBooks().sort((a,b)=>(b.lastReadAt||0)-(a.lastReadAt||0))[0];
  const percent=recent?bookProgress(recent):0;
  const hero=recent?`<section class="hero">
      ${cover(recent,books.indexOf(recent))}
      <div class="hero-text"><div class="eyebrow">${recent.lastReadAt?'正在阅读':'开始阅读'}</div>
      <h2>${e(recent.title)}</h2><div class="hero-chapter">${e(recent.chapters[recent.position.chapter]?.title||'正文')}</div>
      <div class="row">${btn('read',recent.lastReadAt?'继续阅读':'开始阅读','arrow','resume',`data-id="${e(recent.id)}"`)}
        ${meter(percent)}<strong>${percent}%</strong></div></div></section>`:'';
  shell(`<div class="library ${searching?'searching':''} ${query?'queried':''}">
    <div class="row page-heading">
      <h1 class="grow"><span class="desktop">我的书架</span>${brand}</h1>
      <div class="row mobile tools">${ib('shelf-sync','书架同步','cloud')}${ib('find-books','搜索书架','search')}</div>
      ${searchBox('library-query',query,'搜索书名或作者')}
      ${navButton('online','导入书籍','primary desktop')}
      ${btn('cancel-find','取消',null,'cancel link-btn')}</div>
    ${globalThis.location?.origin==='https://bookreader.invalid'&&books.every(b=>b.demo)&&!bookstore.sources.length?
      `<section class="panel"><div class="row wrap between"><strong>从浏览器版迁移书库</strong>${btn('restore','选择备份文件','folder','secondary')}</div>
      <p class="help">在旧版「设置 → 本地备份与恢复」导出完整备份，再选择 JSON 文件。也可在设置中使用云备份恢复。</p></section>`:''}
    ${hero}
    ${recent?`<div class="row toolbar">
        ${[['all','全部'],['reading','在读'],['favorites','收藏']].map(([id,t])=>btn('filter',t,null,'tab'+(filter===id?' active':''),`data-filter="${id}"`)).join('')}
        <div class="grow"></div>
        ${btn('sort-sheet',sorts.find(([k])=>sort===k)[1],'sort','sort','id="sort" aria-label="书架排序"')}
      </div>`:''}
    <div id="cards">${libraryCards()}</div>
    <div class="shelf-bottom row desktop"><b>阅读记录</b><small class="grow">${readingStats()}</small>${navButton('notes','查看书摘 →','link-btn',null)}</div></div>`);
}
function renderOnline(){
  const info=catalog||draft?.catalog;
  const link=`<section class="panel link-form"><h2>目录链接</h2><label for="source-url">网站地址</label>
    <input id="source-url" type="url" value="${e(onlineUrl)}" placeholder="https://…" inputmode="url" enterkeyhint="go" autocomplete="url" autocapitalize="none" spellcheck="false" ${catalogBusy?'disabled':''}>
    ${btn('parse-url',catalogBusy?'解析中…':jobBusy?'请先暂停下载':info?'重新解析':'解析目录','link','primary wide',jobBusy?'disabled':'')}
    <details><summary>自定义解析规则</summary>
    ${[['catalog','目录','#list 或 .listmain'],['content','正文','#chaptercontent 或 #content']].map(([key,t,example])=>`<label for="${key}-selector">${t}选择器</label>
      <input id="${key}-selector" value="${e(selectors[key])}" placeholder="${example}" ${jobBusy?'disabled':''}>`).join('')}</details>
    <p class="help">留空自动识别，支持静态目录及正文分页。仅导入你有权获取的内容。</p></section>`;
  const picker=info?`<section class="panel picker">
    <div class="row">${cover(info,8)}<div class="grow"><h2>${e(info.title)}</h2><small>${e(info.author)} · 共 ${info.chapters.length} 章</small>
      <div id="cached-count">${draft?.completed?.length||0} 章已缓存</div></div></div>
    <div class="two-cols">${[['start','起始章节',range.start],['end','结束章节',Math.min(range.end,info.chapters.length)]].map(([id,t,v])=>
      `<div><label for="range-${id}">${t}</label><input type="number" id="range-${id}" min="1" max="${info.chapters.length}" value="${v}" ${jobBusy||draft?'disabled':''}></div>`).join('')}</div>
    <div class="preview-list">${info.chapters.map((c,i)=>`<div><small>${String(i+1).padStart(2,'0')}</small>${e(c.title)}</div>`).join('')}</div>
    <div class="row wrap">${btn('read-online','在线阅读','book')}${btn('download',draft?'继续下载 / 重试':'下载选中章节','download','primary',jobBusy?'disabled':'')}
      ${jobBusy&&draft?btn('pause-download','暂停','pause')+btn('background-download','后台下载','shelf'):''}
      ${draft?btn('read-downloading','边下边读','book','secondary',draft.bookId?'':'disabled'):''}
      ${draft?.completed?.length?btn('save-draft','缓存加入书架','book','secondary',jobBusy?'disabled':''):''}
      ${draft?btn('discard-draft','清除任务',null,'secondary',jobBusy?'disabled':''):''}</div>
    <p class="help">首章完成后自动入架。切换页面可继续下载，关闭应用后需手动继续。网络错误自动重试两次。</p></section>`:'';
  const target=importView==='chapters'&&!info?'link':importView;
  const choices=`<section class="import-choices">
    ${btn('import','<img src="./folder.svg" alt=""><strong>从本机选择文件</strong><small>TXT　/　文字版 EPUB</small>',null,'file-tile')}
    ${row('import-view','从目录链接导入','link','在线阅读或下载','data-view="link"')}
    ${info?row('import-view','选择下载章节','menu',e(info.title),'data-view="chapters"'):''}
    ${draft?row('task-details','下载任务','download',taskLabel()):''}
    ${row('prefs','恢复本地备份','history','JSON','data-pref="local"')}</section>`;
  shell(heading('导入书籍',btn('import','选择本地文件','folder','secondary desktop'))+
    `<div class="import-layout" data-view="${target}">
      ${target?`<div class="mobile row subhead">${ib('import-view','返回','back','data-view=""')}<h2>${target==='link'?'链接导入':'选择下载章节'}</h2></div>`:''}
      ${link}${picker}<div class="choices">${choices}</div>
      <div id="job-state" class="job-state" ${jobMessage?'':'hidden'}>${e(jobMessage)}</div>${failurePanel()}</div>`);
}
function setJob(message){jobMessage=message;const el=document.querySelector('#job-state');if(el){el.hidden=false;el.textContent=message;}renderTaskbar();}
function taskLabel(){return jobBusy?(jobStop?'正在暂停':'后台抓取中'):draft?.status==='finished'?'抓取已结束':'抓取已暂停';}
function renderTaskbar(){
  let bar=document.querySelector('#download-task');
  if(!bar){bar=document.createElement('aside');bar.id='download-task';bar.className='download-task';bar.setAttribute('aria-label','后台抓取任务');document.body.append(bar);}
  const expanded=taskNotice.expanded;
  bar.hidden=!draft||(!expanded&&!!active);
  bar.classList.toggle('is-collapsed',!expanded);
  document.body.classList.remove('has-download-task');
  updateReaderTaskEntry();
  if(!draft){updateReaderDownload();return;}
  const summary=downloadSummary(draft),readable=!!books.find(b=>b.id===draft.bookId);
  bar.dataset.theme=active?settings.theme:'paper';
  bar.innerHTML=expanded?`<div class="row between"><button class="task-title grow" data-action="task-details" title="查看抓取任务">${icon('download')}<span>${e(draft.catalog.title)}<small>${taskLabel()} · 已缓存 ${summary.completed} / ${summary.total} 章${summary.failed?' · 失败 '+summary.failed:''}</small></span></button>${ib('task-details','任务详情','more')}${ib('dismiss-task','收起提示，继续后台抓取','close')}</div><div class="task-progress" role="progressbar" aria-label="章节缓存进度" aria-valuenow="${summary.completed}" aria-valuemin="0" aria-valuemax="${summary.total}"><i style="width:${summary.percent}%"></i></div>`:`<button class="task-chip" data-action="task-details" title="${taskLabel()}，点击查看任务">${icon('download')}<span>${summary.completed} / ${summary.total}</span></button>`;
  const count=document.querySelector('#cached-count');if(count)count.textContent=`${summary.completed} 章已缓存`;
  document.querySelectorAll('[data-action="read-downloading"]').forEach(b=>b.disabled=!readable);
  const taskStatus=document.querySelector('#task-dialog-status');if(taskStatus)taskStatus.textContent=`${taskLabel()}：已缓存 ${summary.completed} / ${summary.total} 章，失败 ${summary.failed} 章。\n${jobMessage}`;
  const ring=document.querySelector('#task-ring');
  if(ring){ring.style.setProperty('--percent',summary.percent+'%');ring.textContent=summary.percent+'%';}
  const toggle=document.querySelector('#task-dialog-toggle');if(toggle){toggle.textContent=jobBusy?'暂停抓取':'继续抓取 / 重试失败';toggle.disabled=jobBusy&&jobStop;}
  updateReaderDownload();
}
function updateReaderTaskEntry(){
  let entry=document.querySelector('#reader-download-task');
  if(!draft){entry?.remove();return;}
  const tools=document.querySelector('.reader-tools');if(!tools)return;
  if(!entry){entry=document.createElement('button');entry.id='reader-download-task';entry.className='icon-btn reader-task-entry';entry.dataset.action='task-details';tools.insertBefore(entry,tools.querySelector('[data-action="fullscreen"]'));}
  const summary=downloadSummary(draft),label=`${taskLabel()}：${summary.completed} / ${summary.total} 章，点击查看任务`;
  entry.title=label;entry.setAttribute('aria-label',label);entry.dataset.running=String(jobBusy);
  entry.innerHTML=icon('download')+(jobBusy?'<i class="task-indicator-dot"></i>':'');
}
function chapterList(book,start=0,end=book.chapters.length){return book.chapters.slice(start,end).map((c,j)=>{const i=start+j;return `<button class="${i===book.position.chapter?'current':''}" data-action="jump-chapter" data-chapter="${i}" data-source="${e(c.url||'')}"><small>${String(i+1).padStart(2,'0')}</small>${e(c.title)}${book.online?` <small>${isChapterLoaded(c)?'\u5df2\u7f13\u5b58':'\u672a\u52a0\u8f7d'}</small>`:''}</button>`}).join('');}
function resolveChapter(book,element){const byUrl=element.dataset.source?book.chapters.findIndex(c=>c.url===element.dataset.source):-1;return byUrl>=0?byUrl:Number(element.dataset.chapter);}
function updateReaderDownload(){
  const book=current();if(!book)return;
  refreshRail();
  const number=document.querySelector('#reader-chapter-number');if(number)number.textContent=`${book.position.chapter+1} / ${book.chapters.length} 章`;
  const atEnd=book.position.chapter>=book.chapters.length-1;
  const footerNext=document.querySelector('.reader-foot [data-action="next-chapter"]');
  if(footerNext)footerNext.disabled=atEnd;
  const next=document.querySelector('.reader-end [data-action="next-chapter"]');
  if(next){next.disabled=atEnd;next.innerHTML=(next.disabled?(jobBusy&&draft?.bookId===book.id?'下一章抓取中…':'已是最后一章'):'下一章')+icon('arrow');}
  displayProgress(book);
  if(dialog.open&&dialog.dataset.kind==='toc'){
    const list=dialog.querySelector('.dialog-list'),version=book.chapters.length+':'+book.position.chapter+':'+book.chapters.filter(isChapterLoaded).length;
    if(list.dataset.version!==version){const top=list.scrollTop;list.innerHTML=chapterList(book);list.dataset.version=version;list.scrollTop=top;}
  }
}
function publishDownloaded(force=false){
  const target=draft;
  const operation=publishChain.then(async()=>{
    if(!target||draft!==target||!target.completed.length||target.autoPublish===false)return null;
    let book=books.find(b=>b.id===target.bookId)||books.find(b=>b.sourceUrl&&b.sourceUrl===target.catalog.sourceUrl);
    const fresh=!book;
    if(fresh){book=makeBook({title:target.catalog.title,author:target.catalog.author,sourceUrl:target.catalog.sourceUrl,chapters:target.completed});books.push(book);}
    if(active===book.id)updatePosition();
    Object.assign(book,mergeDownloadedBook(book,target.catalog,target.completed));
    target.bookId=book.id;
    if(fresh||force||Date.now()-lastBookWrite>=5000){await persist(book);lastBookWrite=Date.now();}
    if(!active&&page==='library'&&fresh&&books.length===1)renderLibrary();
    if(!active&&page==='library'){const cards=document.querySelector('#cards');if(cards)cards.innerHTML=libraryCards();}
    renderTaskbar();
    return book;
  });
  publishChain=operation.catch(()=>{});return operation;
}
function failurePanel(){return lastFailure?`<section class="panel"><h2>最近一次失败页面诊断</h2><p>${e(lastFailure.chapterTitle||'章节')} · ${e(lastFailure.title||'页面无标题')}</p><p class="small" style="overflow-wrap:anywhere">${e(lastFailure.url)}<br>收到 ${lastFailure.htmlLength||0} 个字符</p><div class="row wrap">${btn('inspect-failure','查看页面信息','search')}${btn('export-failure','导出失败页面（TXT）','download')}</div><div class="help">诊断文件包含本次收到的原始网页，可用于确认正文容器、验证页或动态加载。网页脚本不会在此执行。</div></section>`:'';}
function entries(){
  const field=notesTab==='note'?'notes':'bookmarks';
  return books.flatMap(b=>(b[field]||[]).map(n=>({...n,b})))
    .filter(n=>[n.b.title,n.title,n.quote,n.text,n.b.chapters[n.chapter]?.title].join(' ').toLowerCase().includes(noteQuery.trim().toLowerCase()))
    .sort((a,b)=>b.createdAt-a.createdAt);
}
function noteDetail(n){
  const b=n.b,attrs=`data-id="${e(b.id)}" data-${notesTab}="${e(n.id)}"`;
  return `<div class="entry-detail">
    <div class="row">${cover(b,books.indexOf(b))}<div class="grow"><h2>${e(b.title)}</h2><small>${e(b.author)} · ${e(b.chapters[n.chapter]?.title||'正文')}</small></div>
      ${ib('delete-'+notesTab,notesTab==='note'?'删除笔记':'删除书签','trash',attrs)}</div>
    ${n.quote?`<blockquote class="note-quote">${e(n.quote)}</blockquote>`:''}
    <p>${e(n.text||n.title||'')}</p><small>${new Date(n.createdAt).toLocaleString('zh-CN')}</small>
    ${btn('jump-'+notesTab,'回到原文','arrow','primary',attrs)}</div>`;
}
function renderEntries(){
  const list=entries(),selected=list.find(n=>n.id===selectedNote)||list[0];
  document.querySelector('#entries').innerHTML=list.map(n=>`<button class="entry ${selected===n?'selected':''}" data-action="note-detail" data-entry="${e(n.id)}">
    <strong>${icon(notesTab)}${e(n.b.title)}${icon('more')}</strong>
    <span class="note-quote">${e(n.quote||n.title||n.text)}</span>
    <small>${new Date(n.createdAt).toLocaleString('zh-CN')}</small></button>`).join('')||
    `<div class="empty">${icon(notesTab)}<h3>${noteQuery?'没有匹配的记录':notesTab==='mark'?'阅读时点书签，记下当前位置':'选中文字，保存第一条摘录'}</h3></div>`;
  document.querySelector('#entry-preview').innerHTML=selected?noteDetail(selected):'';
}
function renderNotes(){
  shell(heading('书摘与书签',searchBox('notes-query',noteQuery,'搜索笔记与摘录'))+`<div class="notes-layout">
    <div><div class="segments">${[['note','笔记'],['mark','书签']].map(([id,t])=>btn('notes-tab',t,null,id===notesTab?'selected':'',`data-tab="${id}"`)).join('')}</div>
    <div id="entries"></div></div><section id="entry-preview" class="desktop"></section></div>`);
  renderEntries();
}

function readingOptions(rail=false){
  const key=rail?'rail-':'';
  const choices=(name,label,values)=>`<div class="choice-set"><label>${label}</label>
    <div class="segments ${name}">${values.map(([v,t])=>btn('choose',t,null,'',
      `data-key="${name}" data-value="${v}" aria-label="${t}" aria-pressed="${settings[name]===v}"`)).join('')}</div></div>`;
  return `<div class="settings-grid">
    <div><label for="${key}font-size">字号　<span id="${key}font-size-value">${settings.fontSize}</span></label>
    <div class="row">${btn('resize','A −',null,'secondary','data-step="-1" aria-label="减小字号"')}
      <input id="${key}font-size" data-setting="fontSize" type="range" min="14" max="36" value="${settings.fontSize}">
      ${btn('resize','A +',null,'secondary','data-step="1" aria-label="增大字号"')}</div></div>
    ${choices('font','字体',[['serif','宋体'],['sans','黑体']])}
    ${choices('lineHeight','行距',[1.5,1.75,1.95,2.2,2.5].map(n=>[n,n]))}
    ${choices('theme','纸张',[['paper','暖纸'],['light','清白'],['green','青苔'],['dark','夜读']])}
    ${choices('mode','翻页方式',[['page','整屏翻页'],['scroll','连续滚动']])}
    <div><label for="${key}brightness">页面亮度</label><input id="${key}brightness" data-setting="brightness" type="range" min="45" max="100" value="${settings.brightness}"></div>
    ${choices('width','阅读宽度',[600,760,900,1100].map(n=>[n,n]))}
    ${choices('ttsRate','朗读语速',[0.75,1,1.25,1.5,2].map(n=>[n,n+'×']))}
  </div>`;
}
function changeSetting(name,value){
  const numeric=['fontSize','lineHeight','width','brightness','ttsRate'];
  settings=sanitizeSettings({...settings,[name]:numeric.includes(name)?Number(value):value});
  storage.set('settings',settings).catch(report);
  document.querySelectorAll('[data-key]').forEach(el=>el.setAttribute('aria-pressed',String(settings[el.dataset.key])===el.dataset.value));
  document.querySelectorAll('[data-setting]').forEach(el=>el.value=settings[el.dataset.setting]);
  document.querySelectorAll('[id$="font-size-value"]').forEach(el=>el.textContent=settings.fontSize);
  document.querySelectorAll('[data-action="night"]').forEach(el=>el.innerHTML=settings.theme==='dark'?icon('sun')+'日读':icon('moon')+'夜读');
  const b=current(),ratio=b?.position.ratio;
  if(!b)return;
  readerReady=false;applyReaderSettings();
  requestAnimationFrame(()=>{if(current()===b){pagination?.layout(ratio);readerReady=isChapterLoaded(b.chapters[b.position.chapter])||!b.online;}});
}

const groups=[
  ['reading','阅读偏好','font'],['sync','同步中心','sync'],['cloud','GitHub 云备份','cloud'],
  ['lan','局域网同步','lan'],['local','本地备份与恢复','history'],['updates','版本更新','download'],['about','关于拾页','info']
];
const parentPref=()=>['connection','options','history','overwrite'].includes(pref)?'cloud':'';
function setPref(id){
  if(id!=='connection'){
    document.querySelectorAll('.secret input').forEach(el=>el.type='password');
    document.querySelectorAll('.secret button').forEach(el=>el.setAttribute('aria-pressed','false'));
  }
  pref=id;
  if(page!=='settings'||!document.querySelector('.preferences')){
    page='settings';renderSettings();
  }else updatePref();
  window.scrollTo(0,0);
}
function updatePref(){
  const root=document.querySelector('.preferences');
  if(!root)return;
  const current=pref||'reading',section=parentPref()||current;
  root.dataset.pref=current;
  root.classList.toggle('detail',!!pref);
  root.querySelectorAll('[data-pane]').forEach(el=>el.hidden=el.dataset.pane!==section);
  root.querySelectorAll('.pref-links button').forEach(el=>el.classList.toggle('selected',el.dataset.pref===section));
  root.querySelector('#pref-title').textContent=groups.find(([id])=>id===current)?.[1]||
    ({connection:'连接私有仓库',options:'云端备份选项',history:'历史快照',overwrite:'恢复与覆盖'})[current];
}
function renderSettings(){
  const record=`<div class="stats"><b>累计阅读</b><span><strong>${Math.floor(minutes/60)}</strong> 小时　<strong>${minutes%60}</strong> 分钟</span></div>`;
  const links=([id,title,ico])=>row('prefs',title,ico,`<span class="mobile" data-hint="${id}">${({cloud:cloud.repository,lan:lan.summary,about:'v'+version,reading:settings.font==='serif'?'宋体':'黑体',sync:cloud.summary})[id]||''}</span>`,`data-pref="${id}"`);
  shell(`<div class="preferences">
    <div class="pref-home">${heading('<span class="desktop">偏好设置</span><span class="mobile">设置</span>')}</div>
    <div class="settings-layout">
    <div class="pref-links">
      <div class="mobile">${record}<h3>阅读</h3></div><div>${links(groups[0])}</div>
      <h3 class="mobile">同步与备份</h3><div>${groups.slice(1,5).map(links).join('')}</div>
      <div>${groups.slice(5).map(links).join('')}</div>
    </div>
    <div class="pref-body panel">
      <div class="row subhead">${ib('back-pref','返回','back')}<h2 id="pref-title"></h2></div>
      <section data-pane="reading">${readingOptions()}<p>整屏翻页时可左右滑动或轻点两侧。轻点中央显示工具栏，手机支持音量键翻页。</p></section>
      <section data-pane="sync">
        <div class="sync-card">${icon('cloud')}<h3 data-sync-label>${cloud.summary}</h3><p>同步书架、进度、书签、笔记、收藏和书源。阅读偏好保留在本机。</p></div>
        ${links(groups[2])}${links(groups[3])}${links(groups[4])}${background.html()}
      </section>
      <section data-pane="cloud">${cloud.html()}</section>
      <section data-pane="lan">${lan.html()}</section>
      <section data-pane="local">
        <div class="stats"><h3>本机书库</h3><p>${readingStats()}</p></div>
        <p>书籍保存在本机，清除应用或浏览器数据前请先备份。</p>
        ${row('backup','导出完整备份','download','JSON')}
        <p>包含正文、进度、书签、笔记、书源和偏好设置。</p>
        ${row('restore','从文件恢复','folder','选择备份')}
        <p>按书籍 ID 合并，同一 ID 使用备份内容。</p>
      </section>
      <section data-pane="updates">${cloud.updates()}</section>
      <section data-pane="about"><div class="about">${brand}<p>Windows / Android · v${version}</p></div>
        <h3>支持格式</h3><p>TXT（UTF-8 / UTF-16 / GB18030）和文字 EPUB。暂不支持图片、复杂排版、DRM 和 PDF。朗读取决于设备上的语音引擎。</p>
        ${links(groups[5])}</section>
    </div></div></div>`);
  updatePref();lan.refresh();cloud.refresh();
}
function applyReaderSettings(){const el=document.querySelector('.reader');if(!el)return;el.dataset.theme=settings.theme;dialog.dataset.theme=settings.theme;el.dataset.mode=settings.mode;const themes={paper:['#f8f2e5','#302f29'],light:['#fffefa','#303930'],green:['#e4ecde','#344a37'],dark:['#152523','#c3c9bc']};const [bg,ink]=themes[settings.theme]||themes.paper;el.style.cssText=`--read-bg:${bg};--read-ink:${ink};--read-size:${settings.fontSize}px;--read-line:${settings.lineHeight};--read-width:${settings.width}px;--read-font:${settings.font==='sans'?'"Microsoft YaHei",system-ui':'var(--serif)'};--brightness:${settings.brightness/100}`;}
let pagination=null,readerResizeObserver=null,chapterTurning=false;
let chapterLoad=null,readerNavigation=0;
function originalChapter(chapter,selector,book){
  if(selector?.legado){
    const source=bookstore.sources.find(s=>s.id===book.bookSourceId);
    return legadoChapter(fetchPage,chapter,source?.legado?.ruleContent||selector.legado,book.title);
  }
  return getChapter(fetchPage,chapter,selector);
}
const loadOnlineChapter=createOnlineChapterLoader((chapter,selector,book)=>
  readPreferred(book,chapter,bookstore.sources,fetchPage,()=>originalChapter(chapter,selector,book)));
const switching=sourceSwitch({current,bookstore,fetchPage,original:originalChapter,showDialog,
  async commit(book,index,{text,preferredSource}){
    chapterPrefetch.stop();
    clearTimeout(saveTimer);
    updatePosition();
    const next={...book,preferredSource,lastReadAt:Date.now(),chapters:book.chapters.map((c,i)=>i===index?{...c,text}:c)};
    await persist(next);
    books=books.map(b=>b===book?next:b);
    if(current()!==next)return;
    ++readerNavigation;chapterLoad=null;
    closeDialog();renderReader();resumeChapterPrefetch();
    toast(preferredSource?'已切换至 '+preferredSource.name:'已恢复原书源');
  }
});
const chapterPrefetch=createChapterPrefetcher({load:loadOnlineChapter,
  shouldRun:book=>books.includes(book)&&active===book.id&&!document.hidden&&!jobBusy&&isChapterLoaded(book.chapters[book.position.chapter]),
  persist:async book=>{if(books.includes(book)){await storage.save(book);if(active===book.id)updateReaderDownload();}},
  onError:error=>console.warn('Chapter prefetch paused:',error.message)
});
function resumeChapterPrefetch(){const book=current();if(book)chapterPrefetch.schedule(book,book.position.chapter);}

function chapterBody(book,chapter){
  if(isChapterLoaded(chapter)||!book.online)return readingParagraphs(chapter.text).map(p=>`<p>${e(p)}</p>`).join('');
  const failed=chapterLoad?.bookId===book.id&&chapterLoad?.url===chapter.url&&chapterLoad.error;
  return `<div class="online-chapter-state" role="status"><h2>${failed?'\u672c\u7ae0\u52a0\u8f7d\u5931\u8d25':'\u6b63\u5728\u52a0\u8f7d\u7ae0\u8282\u2026'}</h2><div>${failed?e(chapterLoad.error):'\u6309\u7ae0\u5728\u7ebf\u8bfb\u53d6\uff0c\u65e0\u9700\u6574\u672c\u4e0b\u8f7d'}</div>${failed?btn('retry-online','\u91cd\u8bd5','link','primary')+btn('switch-source','换源','sync')+(chapterLoad.diagnostic?btn('chapter-failure-details','\u67e5\u770b\u5931\u8d25\u9875\u9762','search'):'' ):''}</div>`;
}
function renderReader(pageEntry=0){
  document.body.classList.add('is-reading');
  const b=current();if(!b){active=null;render();return;}readerReady=false;const c=b.chapters[b.position.chapter];
  const chapter=c.title.match(/^(第[^\s]{1,12}[章节回卷篇])\s*(.+)$/u);
  const pct=bookProgress(b);
  const tools=[['toc','目录','list'],['add-note','摘录','note'],['tts','朗读','audio'],
    ...(b.online?[['switch-source','换源','sync']]:[]),['night',settings.theme==='dark'?'日读':'夜读',settings.theme==='dark'?'sun':'moon'],['reader-settings','排版','font']];
  app.innerHTML=`<section class="reader">
    <div class="reader-mini-head">${ib('exit-reader','返回书库','back')}<span class="reader-mini-title grow">${e(b.title)}</span><span class="chapter-name">${e(chapter?.[2]||c.title)}</span></div>
    <div class="reader-mini-foot">
      ${meter(pct)}<span id="mini-progress">${pct}% · 第 ${b.position.chapter+1} / ${b.chapters.length} 章</span>
      <time id="reader-clock">${readerClock()}</time><span class="reader-battery" id="reader-battery" aria-label="电量未知"><span class="battery-icon" aria-hidden="true"><i></i></span><span id="reader-battery-value">—</span></span>
    </div>
    <header class="reader-head">${ib('exit-reader','返回书架','back')}<span class="book-name">${e(b.title)}</span>
      <small class="grow desktop">${e(b.author)}</small>
      <div class="reader-tools">${ib('toc','目录','list')}${ib('search-book','全文搜索','search')}${ib('add-mark','添加书签','bookmark')}
        ${ib('add-note','摘录与笔记','note')}${ib('tts','朗读','audio')}${b.online?ib('switch-source','换源','sync'):''}${ib('reader-settings','阅读设置','settings')}${ib('fullscreen','全屏','full')}</div>
      <aside class="chapters rail"><h2>章节目录</h2><div class="dialog-list"></div></aside>
      <aside class="type-rail rail"><h2>阅读设置</h2>${readingOptions(true)}</aside>
    </header>
    <main class="reader-scroll" id="reader-scroll" tabindex="0" aria-label="阅读正文"><div class="reader-pages">
      <div class="eyebrow" id="reader-chapter-meta">${chapter?e(chapter[1]):'第 '+(b.position.chapter+1)+' 章'}</div>
      <h1 class="chapter-heading">${chapter?`<span class="sr">${e(chapter[1])}</span>`:''}${e(chapter?.[2]||c.title)}</h1>
      <article class="reader-text">${chapterBody(b,c)}</article>
      <div class="reader-end row between">${btn('prev-chapter','上一章','back','secondary',b.position.chapter===0?'disabled':'')}${btn('next-chapter',b.position.chapter===b.chapters.length-1?'已是最后一章':'下一章','arrow','secondary',b.position.chapter===b.chapters.length-1?'disabled':'')}</div>
    </div></main>
    <footer class="reader-foot">
      <div class="chapter-strip">${btn('prev-chapter','上一章','back','chapter-nav',b.position.chapter===0?'disabled':'')}
      <span id="reader-chapter-number">${b.position.chapter+1} / ${b.chapters.length} 章</span>
      <input id="chapter-progress" type="range" min="0" max="100" value="${Math.round(b.position.ratio*100)}" aria-label="本章阅读进度">
      <span class="page-info" id="progress-label">${pct}%</span>${btn('next-chapter','下一章','right','chapter-nav',b.position.chapter===b.chapters.length-1?'disabled':'')}</div>
      <div class="tool-strip">${tools.map(([act,label,ico])=>btn(act,label,ico,'')).join('')}</div>
    </footer></section>`;
  applyReaderSettings();renderTaskbar();updateFullscreenButton();updateReaderStatus();const scroller=document.querySelector('#reader-scroll');
  requestAnimationFrame(()=>{if(!scroller.isConnected||active!==b.id)return;pagination=new ReaderPagination(scroller);pagination.layout(b.position.ratio);pagination.animateEntry(pageEntry);readerReady=isChapterLoaded(c)||!b.online;readerResizeObserver?.disconnect();let lastWidth=scroller.clientWidth,lastHeight=scroller.clientHeight;readerResizeObserver=new ResizeObserver(()=>{if(scroller.clientWidth===lastWidth&&scroller.clientHeight===lastHeight)return;lastWidth=scroller.clientWidth;lastHeight=scroller.clientHeight;if(pagination?.viewport===scroller&&readerReady){const ratio=current()?.position.ratio||0;pagination.layout(ratio);}});readerResizeObserver.observe(scroller);});
  scroller.addEventListener('scroll',()=>{if(!readerReady||document.hidden||!scroller.isConnected)return;updatePosition();clearTimeout(saveTimer);saveTimer=setTimeout(()=>persist(b).catch(()=>{}),300);},{passive:true});
}
function updatePosition(){const b=current(),el=document.querySelector('#reader-scroll');if(!b||!el||!readerReady)return;const max=el.scrollHeight-el.clientHeight;b.position.ratio=pagination?.enabled?pagination.ratio:(max>0?Math.min(1,Math.max(0,el.scrollTop/max)):1);b.lastReadAt=Date.now();const slider=document.querySelector('#chapter-progress');if(slider)slider.value=Math.round(b.position.ratio*100);displayProgress(b);}
function displayProgress(b){
  const percent=bookProgress(b)+'%';
  document.querySelector('.reader-mini-foot .meter i').style.width=percent;
  document.querySelector('#mini-progress').textContent=`${percent} · 第 ${b.position.chapter+1} / ${b.chapters.length} 章`;
  document.querySelector('#progress-label').textContent=percent;
}
function refreshRail(){
  const rail=document.querySelector('.chapters .dialog-list'),b=current();
  if(!rail||!readerControlsVisible||!b||!rail.clientWidth)return;
  // Keep a window around the current chapter. The full list is available from the toolbar.
  const start=Math.max(0,b.position.chapter-30);
  const key=[b.position.chapter,b.chapters.length,jobMessage].join('|');
  if(rail.dataset.version===key)return;
  rail.dataset.version=key;
  rail.innerHTML=chapterList(b,start,start+61)+btn('toc','全部章节','list','link-btn');
  const currentRow=rail.querySelector('.current');
  if(currentRow)rail.scrollTop=currentRow.offsetTop-rail.clientHeight*.45;
}
window.addEventListener('resize',refreshRail);
async function flushPosition(){clearTimeout(saveTimer);updatePosition();const b=current();if(b)await persist(b);}
async function localBook(id){
  const pending=books.find(b=>b.id===id);
  if(!pending)throw Error('书架已变更，请刷新后重试');
  if(!pending.cloudHash)return pending;
  if(!pending.cloudBody)throw Error('此书仅有阅读记录，请重新导入原书或在原设备备份正文');
  toast('正在获取云端正文…');
  const full=await cloud.fetchBook(pending);
  if(!books.includes(pending))throw Error('书架已变更，请重试');
  await persist(full);
  const index=books.indexOf(pending);
  if(index<0)throw Error('书架已变更，请重试');
  books[index]=full;
  return full;
}
async function openBook(id,position,{keepControls=false,entry=0}={}){
  if(books.some(b=>b.id===id&&b.cloudHash))await localBook(id);
  chapterPrefetch.stop();
  const request=++readerNavigation;
  if(!keepControls)readerControlsVisible=false;
  await flushPosition();if(request!==readerNavigation)return false;
  stopSpeech();readerReady=false;active=id;const book=current();if(!book){active=null;return false;}
  if(position)book.position={...position};
  book.lastReadAt=Date.now();
  const chapter=book.chapters[book.position.chapter];
  chapterLoad={bookId:id,url:chapter.url,error:null};
  await persist(book);
  if(request!==readerNavigation||active!==id)return false;
  if(window.BookReaderNative&&!isFullscreen())await setFullscreen(true);
  if(request!==readerNavigation||active!==id)return false;
  renderReader(entry);
  if(isChapterLoaded(chapter)||!book.online){resumeChapterPrefetch();return true;}
  try{
    await loadOnlineChapter(book,book.position.chapter);
    if(books.includes(book))await persist(book);
    if(request!==readerNavigation||active!==id)return false;
    chapterLoad=null;renderReader(entry);resumeChapterPrefetch();return true;
  }catch(error){
    if(request!==readerNavigation||active!==id)return false;
    chapterLoad={bookId:id,url:chapter.url,error:error.message+(error.diagnostic?.url?'\n\u5931\u8d25\u5206\u9875\uff1a'+error.diagnostic.url:''),diagnostic:error.diagnostic||null};
    if(error.diagnostic){lastFailure={...error.diagnostic,chapterTitle:chapter.title,error:error.message,createdAt:Date.now()};await storage.set('lastFailure',lastFailure).catch(report);}
    renderReader();return false;
  }
}
async function changeChapter(delta,ratio=0){const book=current();if(!book)return;const next=book.position.chapter+delta;if(next<0||next>=book.chapters.length)return;await openBook(book.id,{chapter:next,ratio},{keepControls:true,entry:delta});}
async function readOnline(){
  if(document.querySelector('#source-url'))captureOnline();
  const info=catalog||draft?.catalog;if(!info)return;
  const existing=books.find(b=>b.sourceUrl===info.sourceUrl);
  const online=onlineBookFromCatalog(info,existing,selectors);
  if(existing)Object.assign(existing,online);else books.push(online);
  const book=existing||online;
  await persist(book);await openBook(book.id);
}
function turnScreen(direction){
  const el=document.querySelector('#reader-scroll');if(!el||!readerReady||chapterTurning)return;
  const change=()=>{chapterTurning=true;changeChapter(direction,direction<0?1:0).catch(report).finally(()=>{chapterTurning=false;});};
  if(pagination?.enabled){
    if(!pagination.turn(direction)){change();return;}
    updatePosition();clearTimeout(saveTimer);saveTimer=setTimeout(()=>persist(current()).catch(report),300);return;
  }
  if(direction>0&&el.scrollTop+el.clientHeight>=el.scrollHeight-3||direction<0&&el.scrollTop<=2){change();return;}
  el.scrollBy({top:direction*el.clientHeight,behavior:'instant'});
}
function stopSpeech(){speaking=false;speechGeneration++;stopNarration();}
async function toggleSpeech(){if(speaking){stopSpeech();toast('已停止朗读');return;}if(!canNarrate()){toast('当前设备没有可用的语音朗读功能');return;}speaking=true;const generation=++speechGeneration;const paras=[...document.querySelectorAll('.reader-text p')];const top=document.querySelector('#reader-scroll').getBoundingClientRect().top;let index=Math.max(0,paras.findIndex(p=>p.getBoundingClientRect().bottom>top+20));
  toast('开始朗读当前章节');
  try{for(;index<paras.length;index++){if(!speaking||generation!==speechGeneration)return;const paragraph=paras[index];
    dialog.querySelectorAll('.wave i').forEach((bar,i)=>bar.classList.toggle('passed',i/37<=(index+1)/paras.length));
    pagination?.reveal(paragraph);updatePosition();for(const chunk of paragraph.textContent.match(/[\s\S]{1,160}/g)||[]){if(!speaking||generation!==speechGeneration)return;await narrate(chunk,Number(settings.ttsRate));}}if(generation===speechGeneration){stopSpeech();toast('本章朗读结束');}}
  catch(err){if(generation===speechGeneration){stopSpeech();toast(err.message);}}
}
function report(error){console.error(error);toast(error.message||'操作失败');}
async function importFiles(files){let n=0;for(const file of files){try{if(file.size>MAX_FILE)throw new Error('文件超过 64 MB');const bytes=new Uint8Array(await file.arrayBuffer());const data=/\.epub$/i.test(file.name)?await readEpub(bytes):/\.txt$/i.test(file.name)?parseTxt(decodeText(bytes),file.name):null;if(!data)throw new Error('仅支持 TXT / EPUB');const b=makeBook(data);
    const hash=books.some(x=>x.cloudHash)?(await bookKey(b)).slice(5):null;
    const stub=hash&&books.find(x=>x.cloudHash===hash);
    if(stub){const full={...stub,chapters:b.chapters};delete full.cloudHash;delete full.cloudBody;await persist(full);books[books.indexOf(stub)]=full;}
    else{await persist(b);books.push(b);}n++;}catch(err){toast(`${file.name}：${err.message}`);}}if(n){toast(`已导入 ${n} 本书`);if(!active){page='library';render();}}}
function captureOnline(){onlineUrl=document.querySelector('#source-url')?.value.trim()||onlineUrl;selectors={catalog:document.querySelector('#catalog-selector')?.value.trim()||'',content:document.querySelector('#content-selector')?.value.trim()||''};}
async function parseUrl(){
  if(jobBusy)return;
  captureOnline();jobBusy=true;catalogBusy=true;renderOnline();setJob('正在连接网站…');
  try{
    const parsed=await getCatalog(fetchPage,onlineUrl,selectors.catalog,setJob);
    // Switch idle tasks only after parsing succeeds; keep all cached chapters.
    if(draft){
      await publishDownloaded(true);await publishChain;
      await storage.set('draft',null);draft=null;taskNotice.hide();
    }
    catalog=parsed;importView='chapters';window.scrollTo(0,0);
    range={start:1,end:Math.min(50,catalog.chapters.length)};
    setJob(`解析成功：${catalog.title}，共 ${catalog.chapters.length} 章。`);
  }catch(err){
    catalog=null;
    const hint=err.code==='ERR_BACKEND_OUTDATED'?'请重启后台后重试，书架和阅读记录会保留。':err.code==='ERR_RESTRICTED_ADDRESS'||err.message.startsWith('不允许抓取')
      ?'网站连接被地址检查拦截，尚未读取页面。此问题与目录选择器无关，请保留包含域名和 IP 的完整报错以便排查。'
      :'请检查网址、网络连接，或展开高级设置填写网站选择器。';
    setJob(`解析失败：${err.message}\n${hint}`);
  }finally{jobBusy=false;catalogBusy=false;if(page==='online'&&!active)renderOnline();}
}
function download(){
  if(jobPromise||jobBusy)return jobPromise;
  jobPromise=runDownload().finally(()=>{jobPromise=null;});
  return jobPromise;
}
async function runDownload(){
  if(jobBusy)return;
  if(document.querySelector('#source-url'))captureOnline();else if(draft)selectors={...draft.selectors};
  const info=catalog||draft?.catalog;if(!info)return;
  if(!draft){
    range={start:Number(document.querySelector('#range-start')?.value),end:Number(document.querySelector('#range-end')?.value)};
    if(!Number.isInteger(range.start)||!Number.isInteger(range.end)||range.start<1||range.end<range.start||range.end>info.chapters.length){toast('请输入有效章节范围');return;}
    const existing=books.find(b=>b.sourceUrl&&b.sourceUrl===info.sourceUrl);
    const selectedUrls=new Set(info.chapters.slice(range.start-1,range.end).map(c=>c.url));
    draft={catalog:info,selectors:{...selectors},range:{...range},completed:existing?.chapters.filter(c=>selectedUrls.has(c.url)&&isChapterLoaded(c))||[],failed:[],bookId:existing?.id||null};
  }else{draft.selectors={...selectors};range={...draft.range};}
  draft.autoPublish=true;draft.status='running';draft.failed=[];jobBusy=true;jobStop=false;taskNotice.show();
  if(page==='online'&&!active)renderOnline();renderTaskbar();
  try{
    await storage.set('draft',draft);await publishDownloaded();
    const result=await runDownloadQueue({
      chapters:selectedDownloadChapters(draft),completed:draft.completed,
      shouldStop:()=>jobStop,
      fetchChapter:c=>getChapter(fetchPage,c,selectors.content,()=>jobStop),
      onProgress:({chapter,index,total})=>setJob(`正在抓取 ${index+1} / ${total}：${chapter.title}\n已缓存 ${draft.completed.length} 章，可切换书架阅读，抓取会继续。`),
      onRetry:(error,c,attempt)=>setJob(`${c.title}：${error.message}\n${attempt} / 2 次重试…`),
      onAttemptError:async(error,c)=>{if(error.diagnostic){lastFailure={...error.diagnostic,chapterTitle:c.title,error:error.message,createdAt:Date.now()};await storage.set('lastFailure',lastFailure).catch(report);}},
      onChapter:async chapter=>{draft.completed.push(chapter);await publishDownloaded();await storage.set('draft',draft);},
      onFailure:async(error,c)=>{draft.failed.push({url:c.url,title:c.title,error:error.message});await storage.set('draft',draft);renderTaskbar();}
    });
    jobStop=result.stopped;draft.status=jobStop?'paused':'finished';
    await publishDownloaded(true);
    setJob(`${jobStop?'已暂停':'本次抓取结束'}：成功 ${draft.completed.length} 章，失败 ${draft.failed.length} 章。${result.pauseReason?'\n'+result.pauseReason:''}${draft.failed.length?'\n'+draft.failed.slice(0,8).map(f=>`${f.title}：${f.error}`).join('\n'):''}\n已抓取章节自动保存在书架，可随时阅读。`);
  }catch(error){draft.status='paused';setJob('任务中断：'+error.message+'。已缓存的章节可继续下载。');}
  finally{
    jobBusy=false;await storage.set('draft',draft).catch(report);
    renderTaskbar();if(page==='online'&&!active)renderOnline();resumeChapterPrefetch();
  }
}
async function saveDraft(){
  if(!draft?.completed.length)return;
  draft.autoPublish=true;const book=await publishDownloaded(true);await storage.set('draft',draft);
  if(book)toast(`已将 ${book.chapters.length} 章保存到书架`);
}

function validateBackup(data){if(data.bookSources!==undefined){if(!Array.isArray(data.bookSources)||data.bookSources.length>100)throw new Error('\u4e66\u6e90\u5907\u4efd\u65e0\u6548');data.bookSources=data.bookSources.map(normalizeBookSource);}if(data.version!==1||!Array.isArray(data.books)||data.books.length>1000)throw new Error('不是受支持的拾页备份');const ids=new Set();for(const b of data.books){if(typeof b.id!=='string'||!/^[-\w]{1,100}$/.test(b.id)||ids.has(b.id)||typeof b.title!=='string'||typeof b.author!=='string'||!Array.isArray(b.chapters)||!b.chapters.length||b.chapters.length>20000||!b.chapters.every(c=>typeof c.title==='string'&&typeof c.text==='string'))throw new Error('备份书籍数据不完整');ids.add(b.id);if(!b.position||!Number.isInteger(b.position.chapter)||b.position.chapter<0||b.position.chapter>=b.chapters.length||!Number.isFinite(b.position.ratio)||b.position.ratio<0||b.position.ratio>1)throw new Error('备份阅读进度无效');for(const key of ['bookmarks','notes']){if(!Array.isArray(b[key])||!b[key].every(n=>typeof n.id==='string'&&/^[-\w]{1,100}$/.test(n.id)&&Number.isInteger(n.chapter)&&n.chapter>=0&&n.chapter<b.chapters.length&&Number.isFinite(n.ratio)&&n.ratio>=0&&n.ratio<=1&&(key==='notes'?typeof n.text==='string'&&typeof n.quote==='string':typeof n.title==='string')))throw new Error('备份笔记或书签无效');}b.createdAt=Number(b.createdAt)||Date.now();b.favorite=!!b.favorite;}return data;}
function sanitizeSettings(input={}){const out={...defaults};for(const [key,min,max] of [['fontSize',14,36],['lineHeight',1.5,2.5],['width',600,1100],['brightness',45,100],['ttsRate',0.75,2]])if(Number.isFinite(Number(input[key])))out[key]=Math.max(min,Math.min(max,Number(input[key])));for(const [key,values] of [['theme',['paper','light','green','dark']],['font',['serif','sans']],['mode',['scroll','page']]])if(values.includes(input[key]))out[key]=input[key];return out;}

const actions={
  ...bookstore.actions,...switching,
  ...background.actions,...lan.actions,...cloud.actions,
  async nav(el){readerNavigation++;chapterPrefetch.stop();await flushPosition();stopSpeech();active=null;page=el.dataset.page;pref='';importView='';searching=false;query='';render();window.scrollTo(0,0);},
  'confirm-change'(){dialog.close('approved');},
  'shelf-sync'(){
    const pending=books.filter(b=>b.cloudHash);
    showDialog('书架同步',pending.map(b=>row(b.cloudBody?'fetch-body':'reimport',e(b.title),b.cloudBody?'cloud':'file',b.cloudBody?'下载正文':'重新导入',`data-id="${e(b.id)}"`)).join('')+
      `<p>${pending.length?'仅备份进度的书籍需重新导入同一版本。在线书籍可按章加载。':'书架中没有待恢复的正文。'}</p>`,
      btn('prefs','打开同步中心','sync','primary','data-pref="sync"'));
  },
  async 'fetch-body'(el){closeDialog();await localBook(el.dataset.id);if(page==='library'&&!active)renderLibrary();toast('正文已下载');},
  reimport(){closeDialog();actions.import();},
  'find-books'(){searching=true;renderLibrary();document.querySelector('#library-query').focus();},
  'cancel-find'(){query='';searching=false;renderLibrary();},
  'sort-sheet'(){showDialog('书架排序',sorts.map(([id,name,ico])=>row('choose-sort',name,ico,sort===id?'已选':'',`data-sort="${id}"`)).join(''));},
  'choose-sort'(el){sort=el.dataset.sort;closeDialog();renderLibrary();},
  'import-view'(el){importView=el.dataset.view;renderOnline();window.scrollTo(0,0);},
  'back-pref'(){setPref(parentPref());},
  prefs(el){if(dialog.open)closeDialog();setPref(el.dataset.pref);},
  'notes-tab'(el){notesTab=el.dataset.tab;selectedNote='';renderNotes();},
  'note-detail'(el){
    selectedNote=el.dataset.entry;
    const entry=entries().find(n=>n.id===selectedNote);
    if(matchMedia('(max-width: 900px)').matches)showDialog(notesTab==='note'?'笔记详情':'书签详情',noteDetail(entry));
    else renderEntries();
  },
  import(){document.querySelector('#file-input').click();},
  read:el=>openBook(el.dataset.id),
  filter(el){filter=el.dataset.filter;renderLibrary();},
  'close-dialog':closeDialog,
  async 'exit-reader'(){readerNavigation++;chapterPrefetch.stop();await flushPosition();if(isFullscreen())await setFullscreen(false);stopSpeech();active=null;page='library';render();},
  'prev-chapter':()=>changeChapter(-1),'next-chapter':()=>changeChapter(1),
  toc(){const b=current();showDialog('章节目录',`<p class="muted small">${e(b.title)} · ${b.chapters.length} 章</p><div class="dialog-list">${chapterList(b)}</div>`);dialog.dataset.kind='toc';dialog.querySelector('.current')?.scrollIntoView({block:'center'});},
  async 'jump-chapter'(el){const id=active,index=resolveChapter(current(),el);closeDialog();await openBook(id,{chapter:index,ratio:0});},
  async 'add-mark'(){updatePosition();const b=current();const mark={id:uid(),...b.position,title:b.chapters[b.position.chapter].title,createdAt:Date.now()};b.bookmarks.push(mark);await persist(b);toast('已添加书签');},
  'add-note'(){updatePosition();const quote=window.getSelection()?.toString().slice(0,5000)||'';showDialog('摘录与笔记',`<label for="note-quote">摘录（可编辑）</label><textarea id="note-quote" placeholder="选中文字后点击笔记，可自动带入摘录。">${e(quote)}</textarea><label for="note-text">此刻的想法</label><textarea id="note-text" placeholder="写下一点想法…"></textarea>`,btn('save-note','保存笔记','check','primary'));},
  async 'save-note'(){const b=current(),quote=document.querySelector('#note-quote').value.trim(),text=document.querySelector('#note-text').value.trim();if(!quote&&!text){toast('请填写摘录或笔记');return;}b.notes.push({id:uid(),...b.position,quote,text,createdAt:Date.now()});await persist(b);closeDialog();toast('笔记已保存');},
  async 'jump-mark'(el){const b=books.find(b=>b.id===el.dataset.id),mark=b.bookmarks.find(m=>m.id===el.dataset.mark);closeDialog();await openBook(b.id,{chapter:mark.chapter,ratio:mark.ratio});},
  async 'delete-mark'(el){const b=books.find(b=>b.id===el.dataset.id);await recordDelete('bookmark:'+el.dataset.mark);b.bookmarks=b.bookmarks.filter(m=>m.id!==el.dataset.mark);await persist(b);closeDialog();renderNotes();},
  async 'jump-note'(el){const b=books.find(b=>b.id===el.dataset.id),note=b.notes.find(n=>n.id===el.dataset.note);closeDialog();await openBook(b.id,{chapter:note.chapter,ratio:note.ratio});},
  async 'delete-note'(el){const b=books.find(b=>b.id===el.dataset.id);await recordDelete('note:'+el.dataset.note);b.notes=b.notes.filter(n=>n.id!==el.dataset.note);await persist(b);closeDialog();renderNotes();},
  'reader-settings'(){showDialog('阅读设置',readingOptions(),btn('close-dialog','完成','check','primary'));},
  'search-book'(){showDialog('全文搜索',`<div class="input-row"><input id="book-search" placeholder="搜索书中内容…" value="${e(searchTerm)}" aria-label="全文搜索关键字">${btn('run-search','搜索','search','primary')}</div><p class="help">${current()?.online?'\u5728\u7ebf\u4e66\u7c4d\u4ec5\u641c\u7d22\u5df2\u52a0\u8f7d\u7684\u7ae0\u8282':''}</p><div id="search-results" class="dialog-list"></div>`);document.querySelector('#book-search').focus();},
  'run-search'(){const term=document.querySelector('#book-search').value.trim();searchTerm=term;if(!term)return;const b=current(),results=[];let total=0;for(let i=0;i<b.chapters.length;i++){const c=b.chapters[i];let from=0,at;while((at=c.text.toLowerCase().indexOf(term.toLowerCase(),from))!==-1){total++;if(results.length<100)results.push({chapter:i,at,excerpt:c.text.slice(Math.max(0,at-30),at+term.length+60)});from=at+term.length;}}document.querySelector('#search-results').innerHTML=`<p class="help">找到 ${total} 处${total>100?'，显示前 100 处':''}</p>`+results.map(r=>`<button data-action="jump-result" data-chapter="${r.chapter}" data-source="${e(b.chapters[r.chapter].url||'')}" data-at="${r.at}">${e(b.chapters[r.chapter].title)}<div class="result-excerpt">…${e(r.excerpt)}…</div></button>`).join('');},
  async 'jump-result'(el){const at=Number(el.dataset.at);closeDialog();if(!await openBook(active,{chapter:resolveChapter(current(),el),ratio:0}))return;requestAnimationFrame(()=>{let from=0;const raw=current().chapters[current().position.chapter].text;for(const p of document.querySelectorAll('.reader-text p')){const text=p.textContent,start=raw.indexOf(text,from);from=start+text.length;if(start<=at&&at<from){const idx=at-start;p.innerHTML=e(text.slice(0,idx))+'<mark>'+e(text.slice(idx,idx+searchTerm.length))+'</mark>'+e(text.slice(idx+searchTerm.length));pagination?.layout(0);pagination?.reveal(p.querySelector('mark')||p);updatePosition();break;}}});},
  choose(el){changeSetting(el.dataset.key,el.dataset.value);},
  resize(el){changeSetting('fontSize',settings.fontSize+Number(el.dataset.step));},
  night(){changeSetting('theme',settings.theme==='dark'?'paper':'dark');},
  tts(){
    if(speaking)return toggleSpeech();
    const b=current();
    showDialog('朗读',`<div class="row">${cover(b,books.indexOf(b))}<div class="grow"><h2>${e(b.title)}</h2><small>${e(b.chapters[b.position.chapter].title)}</small></div></div>
      <label>朗读语速</label><div class="segments">${[.75,1,1.25,1.5,2].map(n=>btn('choose',n+'×',null,'',`data-key="ttsRate" data-value="${n}" aria-pressed="${settings.ttsRate===n}"`)).join('')}</div>
      <p>从当前可见段落读到本章结束，再次点击朗读可停止。</p>`,btn('speak','开始朗读','play','primary'));
  },
  async speak(){
    if(!canNarrate()){closeDialog();return toggleSpeech();}
    showDialog('正在朗读',`<div class="voice"><h2>${e(current().chapters[current().position.chapter].title)}</h2>
      <div class="wave">${Array.from({length:37},(_,i)=>`<i style="height:${6+Math.abs(Math.sin(i*.62)*Math.cos(i*.21))*34}px"></i>`).join('')}</div>
      ${btn('stop-speech','停止朗读','pause','primary')}</div>`);
    dialog.dataset.kind='speech';
    await toggleSpeech();
    if(dialog.dataset.kind==='speech')closeDialog();
  },
  'stop-speech'(){stopSpeech();closeDialog();},
  async fullscreen(){readerControlsVisible=!readerControlsVisible;updateFullscreenButton();},
  'book-menu'(el){const b=books.find(b=>b.id===el.dataset.id);showDialog('书籍操作',`<div class="row">${cover(b,books.indexOf(b))}<div class="grow"><h2>${e(b.title)}</h2><p class="muted small">${e(b.author)} · ${b.chapters.length} 章 · ${bookProgress(b)}%</p></div></div><div class="menu-actions">${btn('read',b.lastReadAt?'继续阅读':'开始阅读','book','primary',`data-id="${b.id}"`)}${btn('favorite',b.favorite?'取消收藏':'加入收藏','star','secondary',`data-id="${b.id}"`)}${btn('export-txt',b.online?'导出已加载 TXT':'导出 TXT','file','secondary',`data-id="${b.id}"`)}${btn('export-epub',b.online?'导出已加载 EPUB':'导出 EPUB','download','secondary',`data-id="${b.id}"`)}${btn('delete-book','删除书籍','trash','danger',`data-id="${b.id}"`)}</div>`);},
  async favorite(el){const b=books.find(b=>b.id===el.dataset.id);if(b.favorite)await recordDelete('favorite:'+await bookKey(b));b.favorite=!b.favorite;b.favoriteAt=Date.now();await persist(b);closeDialog();render();},
  'delete-book'(el){const b=books.find(b=>b.id===el.dataset.id);showDialog('删除书籍',`<p>确定删除《${e(b.title)}》及其阅读进度、笔记和书签？</p>`,btn('close-dialog','取消')+btn('confirm-delete','删除','trash','danger',`data-id="${b.id}"`));},
  async 'confirm-delete'(el){
    const id=el.dataset.id;
    if(draft?.bookId===id){
      if(jobPromise){jobStop=true;setJob('正在暂停抓取，随后删除书籍…');await jobPromise;}
      draft.autoPublish=false;draft.bookId=null;await storage.set('draft',draft);
    }
    const removing=books.find(b=>b.id===id);if(removing&&cloud.deletes)await recordDelete('book:'+await bookKey(removing));
    await storage.remove(id);books=books.filter(b=>b.id!==id);closeDialog();render();renderTaskbar();toast('书籍已删除');
  },
  async 'export-txt'(el){const b=await localBook(el.dataset.id);await saveFile(filename(b.title)+'.txt',bookText(b.online?cachedBookForExport(b):b));toast('已导出 TXT');},
  async 'export-epub'(el){const b=await localBook(el.dataset.id);await saveFile(filename(b.title)+'.epub',writeEpub(b.online?cachedBookForExport(b):b),'application/epub+zip');toast('已导出 EPUB');},
  'read-online':readOnline,
  'chapter-failure-details'(){if(!chapterLoad?.diagnostic)return;lastFailure={...chapterLoad.diagnostic,chapterTitle:current()?.chapters[current().position.chapter]?.title,error:chapterLoad.error};actions['inspect-failure']();},
  'retry-online'(){const book=current();if(book)return openBook(book.id,{...book.position},{keepControls:true});},
  'parse-url':parseUrl,download,'pause-download'(){jobStop=true;setJob('正在暂停，当前网络请求结束后将保存进度…');},'save-draft':saveDraft,
  async 'background-download'(){readerNavigation++;chapterPrefetch.stop();await flushPosition();stopSpeech();active=null;page='library';closeDialog();render();toast('抓取会在后台继续，已缓存章节自动加入书架');},
  async 'read-downloading'(){const book=books.find(b=>b.id===draft?.bookId);if(!book){toast('首章抓取完成后即可开始阅读');return;}closeDialog();if(active!==book.id)await openBook(book.id);},
  'task-details'(){if(!draft)return;showDialog('后台下载任务',`<div id="task-ring"></div><h3>${e(draft.catalog.title)}</h3><div class="job-state" id="task-dialog-status"></div><div class="row wrap">${btn('toggle-download',jobBusy?'暂停抓取':'继续抓取 / 重试失败','','secondary','id="task-dialog-toggle"')}${btn('read-downloading','阅读已缓存章节','book','primary',draft.bookId?'':'disabled')}${btn('open-download-page','打开抓取页面','link')}</div><p class="help">阅读或切换页面时任务继续运行。新章节会自动追加，不会重新打开正文。</p>`);dialog.dataset.kind='task';renderTaskbar();},
  'toggle-download'(){if(jobBusy){jobStop=true;setJob('正在暂停，当前网络请求结束后将保存进度…');return;}return download();},
  async 'open-download-page'(){readerNavigation++;chapterPrefetch.stop();await flushPosition();stopSpeech();active=null;page='online';importView='chapters';closeDialog();render();},
  'dismiss-task'(){taskNotice.hide();},
  'inspect-failure'(){if(!lastFailure)return;showDialog('抓取失败页面诊断',`<p class="small" style="overflow-wrap:anywhere">${e(lastFailure.url)}</p><p>页面标题：${e(lastFailure.title||'无标题')}<br>网页长度：${lastFailure.htmlLength||0} 字符</p><label>返回页面的文字摘要</label><div class="job-state">${e(lastFailure.preview||'没有可读文字')}</div><label>页面容器标识</label><div class="job-state">${e((lastFailure.containers||[]).join('\n')||'没有 id / class 容器')}</div>`,btn('export-failure','导出失败页面（TXT）','download','primary'));},
  async 'export-failure'(){if(!lastFailure)return;const {html,...info}=lastFailure;await saveFile('拾页-失败页面诊断.txt',JSON.stringify(info,null,2)+'\n\n----- 原始网页 HTML（仅供诊断，不执行脚本）-----\n'+html);toast('诊断文件已导出');},
  async 'discard-draft'(){if(jobBusy||jobPromise)return;await publishChain;draft=null;catalog=null;importView='link';taskNotice.hide();await storage.set('draft',null);jobMessage='任务已清除，书架中的书籍不受影响。';renderOnline();},
  async backup(){
    const missing=books.filter(b=>b.cloudHash&&!b.cloudBody),remote=books.filter(b=>b.cloudHash&&b.cloudBody);
    if(missing.length&&!confirm(`${missing.length} 本书仅有阅读记录（${missing.slice(0,3).map(b=>b.title).join('、')}）。这些书的正文需另行导入，仍要导出吗？`))return;
    if(remote.length){
      if(confirm(`有 ${remote.length} 本书的正文只在云端。是否先下载再备份？`)){
        for(const b of remote)await localBook(b.id);
      }else if(!confirm('跳过下载，仅导出本机已有数据？'))return;
    }
    const payload={version:1,exportedAt:new Date().toISOString(),books,settings,minutes,bookSources:bookstore.sources};const json=JSON.stringify(payload);
    if(new Blob([json]).size>128*1024*1024)throw Error('备份超过 128 MB 的导入限制，请使用云备份或逐本导出');
    await saveFile(`拾页备份-${new Date().toISOString().slice(0,10)}.json`,json,'application/json');toast(books.some(b=>b.cloudHash)?'已导出本机数据，部分书籍仅含阅读记录':'备份已导出');
  },
  restore(){document.querySelector('#backup-input').click();}
};
function filename(s){return s.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,80)||'书籍';}
document.addEventListener('click',event=>{const el=event.target.closest('[data-action]');if(!el||el.disabled)return;const action=actions[el.dataset.action];if(action){if(el.dataset.action==='read')closeDialog();Promise.resolve().then(()=>action(el)).catch(report);}});
document.addEventListener('input',event=>{
  const el=event.target;
  if(el.id==='store-query'&&!el.value)bookstore.resetSearch();
  if(el.id==='source-url')onlineUrl=el.value;
  if(el.id==='catalog-selector')selectors.catalog=el.value;
  if(el.id==='content-selector')selectors.content=el.value;
  if(el.id==='library-query'){
    query=el.value;
    document.querySelector('.library').classList.toggle('queried',!!query);
    document.querySelector('#cards').innerHTML=libraryCards();
  }
  if(el.id==='notes-query'){noteQuery=el.value;renderEntries();}
  if(el.closest('#cloud'))el.closest('#cloud').classList.add('dirty');
  if(el.id==='chapter-progress'){
    pagination?.layout(Number(el.value)/100);updatePosition();clearTimeout(saveTimer);
    saveTimer=setTimeout(()=>persist(current()).catch(report),300);
  }
  if(el.dataset.setting)changeSetting(el.dataset.setting,el.value);
});
document.addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.id==='source-url'){event.preventDefault();if(!jobBusy)parseUrl().catch(report);return;}if(event.key==='Enter'&&event.target.id==='store-query'){event.preventDefault();actions['store-search']().catch(report);return;}if(event.key==='Enter'&&event.target.id==='book-search'){actions['run-search']();return;}if(!active||dialog.open||/INPUT|TEXTAREA|SELECT/.test(event.target.tagName))return;if(['ArrowRight','PageDown','ArrowLeft','PageUp','ArrowDown','ArrowUp',' '].includes(event.key)){event.preventDefault();turnScreen(['ArrowLeft','PageUp','ArrowUp'].includes(event.key)?-1:1);}if(event.key==='Escape')actions['exit-reader']().catch(report);});
let readerControlsVisible=false;
let readerPointer=null;
app.addEventListener('pointerdown',event=>{
  if(event.isPrimary===false){if(readerPointer){readerPointer.cancelled=true;readerPointer.moved=true;}return;}
  const scroller=event.target.closest('#reader-scroll');
  readerPointer=!dialog.open&&scroller&&event.button===0?{
    id:event.pointerId,x:event.clientX,y:event.clientY,start:event.timeStamp,scroller,
    moved:false,cancelled:false,selection:!!window.getSelection()?.toString(),
    interactive:!!event.target.closest('button,input,a,textarea,select')
  }:null;
},{passive:true});
document.addEventListener('pointermove',event=>{
  if(readerPointer?.id===event.pointerId&&Math.hypot(event.clientX-readerPointer.x,event.clientY-readerPointer.y)>10)readerPointer.moved=true;
},{passive:true});
document.addEventListener('pointercancel',event=>{
  if(readerPointer?.id===event.pointerId){readerPointer.moved=true;readerPointer.cancelled=true;}
},{passive:true});
document.addEventListener('pointerup',event=>{
  const pointer=readerPointer;
  if(!pointer||pointer.id!==event.pointerId||pointer.completed)return;
  pointer.completed=true;
  const dx=event.clientX-pointer.x,dy=event.clientY-pointer.y;
  pointer.moved ||= Math.hypot(dx,dy)>10;
  if(dialog.open||!pointer.scroller.isConnected)return;
  const action=readerSwipeAction({dx,dy,duration:event.timeStamp-pointer.start,
    width:pointer.scroller.clientWidth,mode:settings.mode,cancelled:pointer.cancelled,
    selection:pointer.selection||!!window.getSelection()?.toString(),interactive:pointer.interactive});
  if(action)turnScreen(action==='next'?1:-1);
},{passive:true});
app.addEventListener('click',event=>{
  const dragged=readerPointer?.moved||false;readerPointer=null;
  if(dialog.open)return;const scroller=event.target.closest('#reader-scroll');if(!scroller)return;
  const r=scroller.getBoundingClientRect();
  const action=readerTapAction({x:event.clientX-r.left,y:event.clientY-r.top,width:r.width,height:r.height,mode:settings.mode,dragged,selection:!!window.getSelection()?.toString(),interactive:!!event.target.closest('button,input,a,textarea,select')});
  if(action==='fullscreen')actions.fullscreen().catch(report);else if(action==='previous')turnScreen(-1);else if(action==='next')turnScreen(1);
});
document.querySelector('#file-input').addEventListener('change',async event=>{await importFiles([...event.target.files]);event.target.value='';});
document.querySelector('#backup-input').addEventListener('change',async event=>{
  try{
    const file=event.target.files[0];if(!file)return;
    if(file.size>128*1024*1024)throw Error('备份超过 128 MB');
    const payload=validateBackup(JSON.parse(await file.text()));
    const changed=books.some(b=>payload.books.some(item=>item.id===b.id))||
      (bookstore.sources.length&&payload.bookSources&&!sameData(bookstore.sources,payload.bookSources));
    if(changed&&!await confirmChange('从本地备份恢复？','备份中的同一 ID 书籍会覆盖本地记录，备份包含的书源列表和阅读设置也会替换本地配置。','确认恢复'))return;
    const nextSettings=sanitizeSettings(payload.settings),nextMinutes=Math.max(minutes,Number(payload.minutes)||0);
    const remove=books.filter(b=>b.demo&&!b.lastReadAt&&!b.favorite&&!b.notes.length&&!b.bookmarks.length&&
      payload.books.some(item=>item.demo)&&!payload.books.some(item=>item.id===b.id)).map(b=>b.id);
    await storage.syncLibrary({books:payload.books,bookSources:payload.bookSources??bookstore.sources,remove,
      preferences:{settings:nextSettings,minutes:nextMinutes}});
    settings=nextSettings;minutes=nextMinutes;books=await storage.all();await bookstore.load();
    render();toast('备份已恢复');
  }catch(err){report(err);}finally{event.target.value='';}
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    chapterPrefetch.stop();stopSpeech();
    if(active){
      savingOnHide=true;
      flushPosition().catch(report).finally(()=>{savingOnHide=false;});
    }
  }else{
    if(refreshAfterSync){
      refreshAfterSync=false;
      const book=current();
      if(!book||book.cloudHash){active=null;page='library';render();}
      else if(book.online&&!isChapterLoaded(book.chapters[book.position.chapter]))openBook(book.id).catch(report);
      else renderReader();
    }
    resumeChapterPrefetch();
  }
});
window.addEventListener('pagehide',()=>{chapterPrefetch.stop();flushPosition().catch(()=>{});stopSpeech();});
setInterval(()=>{if(active&&!document.hidden){minutes++;storage.set('minutes',minutes).catch(report);}},60000);

const demo={title:'山间来信',author:'拾页 · 原创示例',chapters:[{title:'第一章 风从书页间经过',text:'午后的光落在桌角，一本书安静地摊开。窗外的树影轻轻移动，像是在替时间翻页。\n\n这是拾页为你准备的一封短信，也是一段可以随时开始的阅读。你可以调大字号，换一种背景，或者给此刻留一个书签。\n\n我们常常以为，阅读需要一整块空闲。可故事并不挑剔时间：等水烧开的几分钟，旅途中短暂的停靠，夜晚关灯前的一小会儿，都能容下一页。\n\n山里的邮差把信放在木门前。信封上没有邮票，只有一枚浅绿色的叶子。\n\n“等你看到这封信的时候，”信里这样写，“河水应该已经暖了。来走走吧，带一本还没读完的书。”\n\n她将信纸折好，夹在书里。行李不多，一件外套，一只水杯，还有那本从去年读到今年的游记。\n\n她并不急着知道终点。那些在地图上没有名字的小路，也许才藏着这次出发的理由。\n\n试着选中这一段，再点击顶部的笔记图标。你可以保存摘录，也可以只写下自己的想法。阅读进度会自动保存，下次打开仍会回到这里。'},{title:'第二章 一条不着急的河',text:'路走到村口，河流恰好转了一个弯。岸边有一把长椅，椅背上落着几片新叶。\n\n她坐下来，打开书。游记里的旅人正在穿过一片沙漠，而她面前是一条不着急的河。两种风景，在同一个下午相遇。\n\n有时候，远方并不遥远。你读过的句子，会替你先抵达一些地方；等真正走到那里，又像认出一位旧友。\n\n天色慢慢柔和下来。她在空白处写道：“今天没有完成什么重要的事。但我听见了水流的声音。”\n\n这段示例文字由拾页提供。现在，你可以返回书架，导入自己的 TXT 或 EPUB，也可以在链接导入中尝试抓取有权下载的小说。\n\n愿每一次翻页，都为你留下一点安静。'}]};
async function init(){
  let libraryReady=false;
  try{
    [books,settings,draft,minutes,lastFailure]=await Promise.all([storage.all(),storage.get('settings'),storage.get('draft'),storage.get('minutes'),storage.get('lastFailure')]);
    libraryReady=true;await bookstore.load();deleted=combineDeletes(await storage.get('deleted'));settings=sanitizeSettings(settings);minutes=Number(minutes)||0;
    if(!await storage.get('initialized')){const b=makeBook({...demo,demo:true});await persist(b);books.push(b);await storage.set('initialized',true);}
    if(draft){
      taskNotice.show();catalog=draft.catalog;onlineUrl=catalog.sourceUrl;selectors=draft.selectors;range=draft.range;
      if(draft.status!=='finished')draft.status='paused';
      if(draft.autoPublish!==false)await publishDownloaded(true);
      await storage.set('draft',draft);
      jobMessage=draft.status==='finished'?`上次抓取已结束：${catalog.title}，已缓存 ${draft.completed.length} 章。`:`发现未完成任务：${catalog.title}，已缓存 ${draft.completed.length} 章。可继续抓取。`;
    }
    await background.init();
    render();
    await cloud.init().catch(report);lan.init().catch(report);
    const maintain=()=>bookstore.tick(()=>!document.hidden&&!active&&syncIdle()&&!lan.busy&&!cloud.busy).catch(report);
    setInterval(maintain,60000);
    document.addEventListener('visibilitychange',maintain);
    maintain();
  }catch(err){
    console.error('Reader initialization failed:',err);
    const title=libraryReady?'阅读器启动失败':'无法打开本地书库';
    const help=libraryReady?'程序初始化出错，请刷新页面或重启阅读器；无需清理书库数据。':'请使用启动脚本打开，不要直接双击 HTML；并允许此应用使用本地存储。';
    app.innerHTML=`<main class="main" style="margin:0"><h1>${title}</h1><p>${e(err.message)}</p><p>${help}</p></main>`;
  }
}

init();

function updateFullscreenButton(){
  const reader=document.querySelector('.reader');
  if(reader){applyReaderControls(reader,readerControlsVisible);refreshRail();}
  document.body.classList.toggle('is-immersive',!!reader&&!readerControlsVisible);
}
window.bookReaderBack=()=>{
  if(dialog.open){dialog.close();return true;}
  if(!active){
    if(page==='settings'&&pref){setPref(parentPref());return true;}
    if(page==='library'&&searching){actions['cancel-find']();return true;}
    if(page==='online'&&importView){importView='';renderOnline();return true;}
    if(page==='store')return bookstore.back();
    return false;
  }
  if(!readerControlsVisible){readerControlsVisible=true;updateFullscreenButton();}
  else actions['exit-reader']().catch(report);
  return true;
};
window.addEventListener('reader-fullscreen-change',updateFullscreenButton);
document.addEventListener('fullscreenchange',updateFullscreenButton);

let statusPending=false;
async function updateReaderStatus(){
  const clock=document.querySelector('#reader-clock');
  if(!clock)return;
  clock.textContent=readerClock();
  if(statusPending)return;
  statusPending=true;
  try{
    const status=await getReaderStatus(),battery=batteryDisplay(status);
    const el=document.querySelector('#reader-battery'),value=document.querySelector('#reader-battery-value');
    if(value)value.textContent=battery.text;
    if(el){el.style.setProperty('--battery-level',`${battery.percent??0}%`);el.classList.toggle('is-charging',battery.charging);el.classList.toggle('is-unknown',battery.percent===null);el.setAttribute('aria-label',`\u7535\u91cf ${battery.text}${battery.charging?' \u5145\u7535\u4e2d':''}`);}
    for(const [key,css] of [['safeTop','--reader-safe-top'],['safeBottom','--reader-safe-bottom']]){
      if(Number.isFinite(status[key]))document.documentElement.style.setProperty(css,`${Math.max(0,status[key])}px`);
    }
  }finally{statusPending=false;}
}
setInterval(()=>{if(active&&!document.hidden)updateReaderStatus();},15000);
window.addEventListener('resize',()=>{if(active)updateReaderStatus();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&active)updateReaderStatus();});

document.fonts?.addEventListener('loadingdone',()=>{if(active&&readerReady)pagination?.layout(current()?.position.ratio||0);});

window.bookReaderVolumePage=(direction,repeat=0)=>{
  const action=readerVolumeAction({direction,reading:!!active&&!document.hidden,
    immersive:!readerControlsVisible&&isFullscreen(),dialogOpen:dialog.open,
    editing:!!document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')});
  if(!action)return false;
  if(repeat===0)turnScreen(action==='previous'?-1:1);return true;
};

window.addEventListener('online',resumeChapterPrefetch);
