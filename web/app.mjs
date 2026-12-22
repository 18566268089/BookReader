import {createChapterPrefetcher} from './chapter-prefetch.mjs';
import {createBookstore} from './bookstore.mjs';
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

const paths={book:'M4 4h6l2 2 2-2h6v15h-6l-2 2-2-2H4z M12 6v15',shelf:'M4 4v16M9 6v14M14 3v17M17 5l4 14M2 21h20',link:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',note:'M5 3h14v18H5zM8 8h8M8 12h8M8 16h5',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z',plus:'M12 5v14M5 12h14',search:'M21 21l-5-5M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14',arrow:'M5 12h14M14 7l5 5-5 5',back:'M19 12H5M10 7l-5 5 5 5',close:'M6 6l12 12M18 6 6 18',more:'M5 12h.01M12 12h.01M19 12h.01',download:'M12 3v12M7 10l5 5 5-5M4 16v5h16v-5',star:'m12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',bookmark:'M6 3h12v18l-6-4-6 4z',list:'M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01',sun:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',audio:'M4 9h4l5-5v16l-5-5H4zM17 8q5 4 0 8M19 4q9 8 0 16',full:'M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5',trash:'M3 6h18M8 6V3h8v3M6 6l1 15h10l1-15M10 10v7M14 10v7',leaf:'M20 3Q2 1 4 16q8 10 16-13ZM4 20 15 9',check:'m5 12 4 4L19 6',clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2'};
const icon=(name)=>`<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]||paths.book}"/></svg>`;
const btn=(action,label,ico,cls='secondary',attrs='')=>`<button class="${cls}" data-action="${action}" ${attrs}>${ico?icon(ico):''}${label}</button>`;
const ib=(action,label,ico,attrs='')=>`<button class="icon-btn" data-action="${action}" title="${label}" aria-label="${label}" ${attrs}>${icon(ico)}</button>`;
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
  onImport:async(info,source,read)=>{
    const existing=books.find(b=>b.sourceUrl===info.sourceUrl);
    const online=onlineBookFromCatalog(info,existing,source.selectors);
    online.bookSourceId=source.id;
    if(existing)Object.assign(existing,online);else books.push(online);
    const book=existing||online;await persist(book);
    if(read)await openBook(book.id);else toast('\u5df2\u52a0\u5165\u4e66\u5e93\uff0c\u6253\u5f00\u540e\u6309\u7ae0\u5728\u7ebf\u52a0\u8f7d');
  }
});
const background=createBackgroundSync({host:()=>window.BookReaderNative,hidden:()=>document.hidden,storage});
let savingOnHide=false,refreshAfterSync=false;
const syncIdle=()=>!jobBusy&&!jobPromise&&!dialog.open&&!savingOnHide&&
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
const cloud=cloudControls({background,idle:()=>syncIdle()&&!lan.busy,library:snapshot,apply:applyLibrary,validate:validateBackup,toast});
const lan=createLanSync({background,
  idle:()=>syncIdle()&&!cloud.busy,atSettings:()=>page==='settings',showDialog,closeDialog,dialog,toast,validate:validateBackup,
  snapshot:()=>({...snapshot(),syncDeletes:cloud.deletes}),apply:applyLibrary
});
window.bookReaderSyncSignal=event=>background.signal(event,cloud,lan);
function toast(message){const el=document.querySelector('#toast');el.textContent=message;el.classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('visible'),4000);}
function showDialog(title,body,actions=''){stopSpeech();dialog.dataset.kind='';dialog.innerHTML=`<div class="row between dialog-head"><h2>${e(title)}</h2>${ib('close-dialog','关闭','close')}</div>${body}${actions?`<div class="dialog-actions">${actions}</div>`:''}`;if(!dialog.open)dialog.showModal();}
function closeDialog(){dialog.close();}
async function persist(book){try{await storage.save(book);}catch(err){toast('保存失败：'+err.message);throw err;}}
function cover(book,idx=0){const colors=[['#4d6759','#f2eed6'],['#c5af89','#493e2b'],['#717d8c','#f4efdf'],['#b57960','#fff0db'],['#a5ab8f','#f8f3dc'],['#d0c7af','#4e503c']];const c=colors[idx%colors.length];return `<div class="cover" style="--cover:${c[0]};--cover-ink:${c[1]}"><span class="cover-kicker">SHIYE / READING</span><span class="cover-title">${e(book.title.slice(0,24))}</span><span class="cover-line"></span><span class="cover-author">${e(book.author.slice(0,18))}</span></div>`;}
function shell(content){
  chapterPrefetch.stop();
  if(window.BookReaderNative&&isFullscreen())setFullscreen(false).catch(report);
  document.body.classList.remove('is-reading','is-immersive');
  const navs=[['store','\u4e66\u57ce','book',''],['library','我的书架','shelf',books.length],['online','链接导入','link',''],['notes','书签与笔记','note',''],['settings','偏好设置','settings','']];
  app.innerHTML=`<div class="shell"><aside class="sidebar"><div class="brand"><img src="./icon.svg" alt=""> <div>拾页<span class="brand-sub">A LITTLE TIME TO READ</span></div></div>${navs.map(([id,label,ico,n])=>`<button class="nav-item ${page===id?'active':''}" data-action="nav" data-page="${id}">${icon(ico)}<span>${label}</span><span class="nav-count">${n}</span></button>`).join('')}<div class="sidebar-bottom"><div class="seed">${icon('leaf')} 每一页，都是新的抵达。</div>拾页 BOOKREADER · ${version}<br>本地保存 · 离线阅读</div></aside><main class="main"><div class="topbar row between"><div class="breadcrumb">个人阅读空间 <span>/</span> ${navs.find(n=>n[0]===page)?.[1]}</div><div class="mobile-brand"><img src="./icon.svg" alt="">拾页</div><div class="local-badge"><i class="dot"></i>${window.BookReaderNative?'Android 本地书库':'本地书库'}</div></div>${content}</main></div>`;
  renderTaskbar();
}
function heading(title,subtitle,action=''){return `<div class="row between page-heading"><div><div class="eyebrow">YOUR QUIET CORNER</div><h1>${title}</h1><p>${subtitle}</p></div>${action}</div>`;}
function render(){if(active){renderReader();return;}if(page==='library')renderLibrary();else if(page==='store')bookstore.render();else if(page==='online')renderOnline();else if(page==='notes')renderNotes();else renderSettings();}
function libraryCards(){
  let list=books.filter(b=>(filter!=='favorites'||b.favorite)&&(filter!=='reading'||b.lastReadAt)&&(!query||`${b.title} ${b.author}`.toLowerCase().includes(query.toLowerCase())));
  list.sort((a,b)=>sort==='title'?a.title.localeCompare(b.title,'zh-CN'):sort==='added'?b.createdAt-a.createdAt:(b.lastReadAt||b.createdAt)-(a.lastReadAt||a.createdAt));
  return list.length?`<div class="book-grid">${list.map(b=>`<article class="book-card"><button class="cover-button" data-action="read" data-id="${b.id}" aria-label="阅读 ${e(b.title)}">${cover(b,books.indexOf(b))}</button><span class="book-title">${e(b.title)}</span><div class="book-meta">${e(b.author)}${b.favorite?' · 已收藏':''}</div><button class="icon-btn book-menu" data-action="book-menu" data-id="${b.id}" title="书籍操作" aria-label="书籍操作">${icon('more')}</button><div class="progress-line"><i style="width:${bookProgress(b)}%"></i></div><div class="book-status">${b.cloudHash?(b.cloudBody?'云端 · ':'待导入 · '):b.online?'\u5728\u7ebf \u00b7 ':''}${b.lastReadAt?`已读 ${bookProgress(b)}%`:'尚未开始'} <span style="float:right">${b.chapters.length} 章</span></div></article>`).join('')}</div>`:`<div class="empty">${icon('book')}<h2>${query?'没有找到这本书':'给书架添一本好书'}</h2><p>${query?'试试其他书名或作者。':'导入 TXT、EPUB，或通过小说目录链接添加书籍。'}</p>${btn('import','导入书籍','plus','primary')}</div>`;
}
function renderLibrary(){
  const recent=[...books].sort((a,b)=>(b.lastReadAt||0)-(a.lastReadAt||0))[0];
  const hero=recent?`<div class="hero"><section class="continue"><div class="hero-cover">${cover(recent,books.indexOf(recent))}</div><div class="grow"><div class="eyebrow">${recent.lastReadAt?'CONTINUE READING · 继续阅读':'START A NEW JOURNEY · 开始阅读'}</div><h2>${e(recent.title)}</h2><p>${e(recent.chapters[recent.position.chapter]?.title||'正文')} · 已读 ${bookProgress(recent)}%</p>${btn('read','翻开下一页','arrow','primary',`data-id="${recent.id}"`)}</div></section><aside class="quote"><span class="quote-mark">“</span><blockquote>把喧嚣留在窗外，<br>把时间留给阅读。</blockquote><small>A BOOK. A BREATH. A MOMENT.</small></aside></div>`:'';
  shell(heading('我的书架',`这里收藏着你的 ${books.length} 本书，和还未抵达的远方。`,btn('import','导入书籍','plus','primary'))+hero+`<div class="toolbar row"><div class="tabs">${[['all','全部书籍'],['reading','正在阅读'],['favorites','我的收藏']].map(([id,t])=>`<button class="tab ${filter===id?'active':''}" data-action="filter" data-filter="${id}">${t}</button>`).join('')}</div><div class="grow"></div><div class="search-box">${icon('search')}<input id="library-query" aria-label="搜索书名或作者" placeholder="搜索书名、作者…" value="${e(query)}"></div><select class="sort" id="sort" aria-label="书架排序"><option value="recent" ${sort==='recent'?'selected':''}>最近阅读</option><option value="added" ${sort==='added'?'selected':''}>添加时间</option><option value="title" ${sort==='title'?'selected':''}>书名排序</option></select></div><div id="cards">${libraryCards()}</div><div class="footer-note">${icon('leaf')} 不必匆忙，好故事值得慢慢读。</div>`);
}
function renderOnline(){
  const info=catalog||draft?.catalog;
  shell(heading('把故事带回来','粘贴小说目录链接，将章节保存到本地，随时离线阅读。')+`<section class="panel"><div class="step-label">01 / 解析小说目录</div><h2>从一个链接开始</h2><div class="input-row"><input id="source-url" aria-label="小说目录网址" type="url" value="${e(onlineUrl)}" placeholder="https://…" inputmode="url" enterkeyhint="go" autocomplete="url" autocapitalize="none" spellcheck="false" ${catalogBusy?'disabled':''}>${btn('parse-url',catalogBusy?'解析中…':jobBusy?'请先暂停下载':'解析目录','link','primary',jobBusy?'disabled':'')}</div><details><summary>高级设置 · 自定义网站解析规则</summary><div class="two-cols"><div class="field"><label for="catalog-selector">目录 CSS 选择器（可选）</label><input id="catalog-selector" value="${e(selectors.catalog)}" placeholder="#list 或 .listmain" ${jobBusy?'disabled':''}></div><div class="field"><label for="content-selector">正文 CSS 选择器（可选）</label><input id="content-selector" value="${e(selectors.content)}" placeholder="#chaptercontent 或 #content" ${jobBusy?'disabled':''}></div></div></details><div class="help">支持静态小说目录、目录分页和正文分页。需要登录或验证码的页面可能无法抓取。仅导入你有权获取的内容。</div></section>${info?`<section class="panel"><div class="step-label">02 / 选择章节并下载</div><div class="row between"><div><h2>${e(info.title)}</h2><small>${e(info.author)} · 发现 ${info.chapters.length} 个章节</small></div><span class="badge" id="cached-count">${draft?.completed?.length||0} 章已缓存</span></div><div class="two-cols"><div class="field"><label for="range-start">从第几章开始</label><input type="number" id="range-start" min="1" max="${info.chapters.length}" value="${range.start}" ${jobBusy||draft?'disabled':''}></div><div class="field"><label for="range-end">到第几章结束</label><input type="number" id="range-end" min="1" max="${info.chapters.length}" value="${Math.min(range.end,info.chapters.length)}" ${jobBusy||draft?'disabled':''}></div></div><div class="preview-list">${info.chapters.slice(0,8).map((c,i)=>`${i+1}. ${e(c.title)}`).join('<br>')}${info.chapters.length>8?'<br>…':''}</div><div class="row wrap">${btn('read-online','\u5728\u7ebf\u9605\u8bfb','book','primary')}${btn('download',draft?'继续抓取 / 重试失败':'开始抓取','download','primary',jobBusy?'disabled':'')}${jobBusy&&draft?btn('pause-download','暂停','','secondary')+btn('background-download','后台抓取，返回书架','shelf','secondary'):''}${draft?btn('read-downloading','边下边读','book','secondary',draft.bookId?'':'disabled'):''}${draft?.completed?.length?btn('save-draft','将已抓取章节加入书架','book','secondary',jobBusy?'disabled':''):''}${draft?btn('discard-draft','清除任务','','secondary',jobBusy?'disabled':''):''}</div><div class="help">串行抓取，每章间隔 1 秒；网络错误重试两次；正文识别错误不重复重试。切换页面或进入阅读不会暂停；首章完成后自动入架。关闭应用后需手动继续，已完成章节不会重复下载。</div></section>`:''}<div id="job-state" class="job-state" ${jobMessage?'':'hidden'}>${e(jobMessage)}</div>${failurePanel()}`);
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
function chapterList(book){return book.chapters.map((c,i)=>`<button class="${i===book.position.chapter?'current':''}" data-action="jump-chapter" data-chapter="${i}" data-source="${e(c.url||'')}">${i+1}. ${e(c.title)}${book.online?` <small>${isChapterLoaded(c)?'\u5df2\u7f13\u5b58':'\u672a\u52a0\u8f7d'}</small>`:''}</button>`).join('');}
function resolveChapter(book,element){const byUrl=element.dataset.source?book.chapters.findIndex(c=>c.url===element.dataset.source):-1;return byUrl>=0?byUrl:Number(element.dataset.chapter);}
function updateReaderDownload(){
  const book=current();if(!book)return;
  const meta=document.querySelector('#reader-chapter-meta');if(meta)meta.textContent=`${book.position.chapter+1} / ${book.chapters.length} · ${book.author}`;
  const number=document.querySelector('#reader-chapter-number');if(number)number.textContent=`${book.position.chapter+1} / ${book.chapters.length} 章`;
  const atEnd=book.position.chapter>=book.chapters.length-1;
  const footerNext=document.querySelector('.reader-foot [data-action="next-chapter"]');
  if(footerNext)footerNext.disabled=atEnd;
  const next=document.querySelector('.reader-end [data-action="next-chapter"]');
  if(next){next.disabled=atEnd;next.innerHTML=(next.disabled?(jobBusy&&draft?.bookId===book.id?'下一章抓取中…':'已是最后一章'):'下一章')+icon('arrow');}
  const progress=document.querySelector('#progress-label');if(progress)progress.textContent=`已读 ${bookProgress(book)}%`;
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
    const count=document.querySelector('[data-action="nav"][data-page="library"] .nav-count');if(count)count.textContent=books.length;
    if(!active&&page==='library'){const cards=document.querySelector('#cards');if(cards)cards.innerHTML=libraryCards();}
    renderTaskbar();
    return book;
  });
  publishChain=operation.catch(()=>{});return operation;
}
function failurePanel(){return lastFailure?`<section class="panel"><h2>最近一次失败页面诊断</h2><p>${e(lastFailure.chapterTitle||'章节')} · ${e(lastFailure.title||'页面无标题')}</p><p class="small" style="overflow-wrap:anywhere">${e(lastFailure.url)}<br>收到 ${lastFailure.htmlLength||0} 个字符</p><div class="row wrap">${btn('inspect-failure','查看页面信息','search')}${btn('export-failure','导出失败页面（TXT）','download')}</div><div class="help">诊断文件包含本次收到的原始网页，可用于确认正文容器、验证页或动态加载。网页脚本不会在此执行。</div></section>`:'';}
function renderNotes(){
  const marks=books.flatMap(b=>(b.bookmarks||[]).map(m=>({b,...m}))),notes=books.flatMap(b=>(b.notes||[]).map(n=>({b,...n})));
  shell(heading('留住读到的瞬间',`${marks.length} 个书签，${notes.length} 条笔记。`)+`<section class="panel"><h2>${icon('bookmark')} 我的书签</h2>${marks.length?marks.map(m=>`<div class="list-row"><button class="grow" data-action="jump-mark" data-id="${m.b.id}" data-mark="${m.id}">${e(m.b.title)} · ${e(m.title)}<br><small>${new Date(m.createdAt).toLocaleDateString('zh-CN')}</small></button>${ib('delete-mark','删除书签','trash',`data-id="${m.b.id}" data-mark="${m.id}"`)}</div>`).join(''):'<p>阅读时点击书签图标，记下当前的位置。</p>'}</section><section class="panel"><h2>${icon('note')} 阅读笔记</h2>${notes.length?notes.sort((a,b)=>b.createdAt-a.createdAt).map(n=>`<div class="list-row"><div class="grow"><small>${e(n.b.title)} · ${e(n.b.chapters[n.chapter]?.title||'正文')}</small>${n.quote?`<div class="note-quote">${e(n.quote)}</div>`:''}<div style="white-space:pre-wrap">${e(n.text)}</div></div>${ib('jump-note','返回原文','arrow',`data-id="${n.b.id}" data-note="${n.id}"`)}${ib('delete-note','删除笔记','trash',`data-id="${n.b.id}" data-note="${n.id}"`)}</div>`).join(''):'<p>阅读时选中文字，再点击笔记图标，即可保存摘录与想法。</p>'}</section>`);
}
function readingOptions(){return `<div class="settings-grid"><div><label for="font-size">字号 <span id="font-size-value">${settings.fontSize}</span></label><input id="font-size" data-setting="fontSize" type="range" min="14" max="36" value="${settings.fontSize}"></div><div><label for="line-height">行距</label><select id="line-height" data-setting="lineHeight">${[1.5,1.75,1.95,2.2,2.5].map(n=>`<option ${Number(settings.lineHeight)===n?'selected':''}>${n}</option>`).join('')}</select></div><div><label for="theme">阅读背景</label><select id="theme" data-setting="theme">${[['paper','暖纸'],['light','清白'],['green','青苔'],['dark','夜读']].map(([v,t])=>`<option value="${v}" ${settings.theme===v?'selected':''}>${t}</option>`).join('')}</select></div><div><label for="font">阅读字体</label><select id="font" data-setting="font"><option value="serif" ${settings.font==='serif'?'selected':''}>宋体 / 衬线</option><option value="sans" ${settings.font==='sans'?'selected':''}>黑体 / 无衬线</option></select></div><div><label for="mode">翻页方式</label><select id="mode" data-setting="mode"><option value="scroll" ${settings.mode==='scroll'?'selected':''}>连续滚动</option><option value="page" ${settings.mode==='page'?'selected':''}>整屏翻页（左右滑动 / 点击两侧）</option></select></div><div><label for="read-width">阅读宽度</label><select id="read-width" data-setting="width">${[600,760,900,1100].map(v=>`<option ${Number(settings.width)===v?'selected':''}>${v}</option>`).join('')}</select></div><div><label for="brightness">页面亮度</label><input id="brightness" data-setting="brightness" type="range" min="45" max="100" value="${settings.brightness}"></div><div><label for="tts-rate">朗读语速</label><select id="tts-rate" data-setting="ttsRate">${[0.75,1,1.25,1.5,2].map(v=>`<option ${Number(settings.ttsRate)===v?'selected':''}>${v}</option>`).join('')}</select></div></div>`;}
function renderSettings(){shell(heading('让阅读更合心意','调整你的阅读空间，照顾每一次沉浸。')+`<section class="panel"><h2>阅读偏好</h2>${readingOptions()}</section><section class="panel"><h2>书库与数据</h2>${background.html()}${lan.html()}${cloud.html()}<div class="setting-group row between wrap"><div><h3>完整备份</h3><p>包含正文、进度、书签、笔记和偏好设置。备份文件可跨设备手动恢复。</p></div>${btn('backup','导出备份','download')}</div><div class="setting-group row between wrap"><div><h3>恢复备份</h3><p>按书籍 ID 合并；相同 ID 的书籍使用备份内容。</p></div>${btn('restore','导入备份','plus')}</div><div class="setting-group"><h3>本地阅读记录</h3><p>${books.length} 本书 · ${books.reduce((n,b)=>n+b.chapters.length,0)} 个章节 · 累计阅读约 ${minutes} 分钟</p><p>书籍保存在当前应用或浏览器内。清除应用数据、浏览器网站数据或更换浏览器会影响书库，请定期备份。</p></div></section>${cloud.updates()}<section class="panel"><h2>关于拾页</h2><p>Windows / Android · 版本 ${version}<br>支持 TXT（UTF-8 / UTF-16 / GB18030）与文字 EPUB。图片、复杂排版、DRM、PDF 暂不支持。朗读取决于设备可用的语音引擎。</p></section>`);lan.refresh();cloud.refresh();}
function applyReaderSettings(){const el=document.querySelector('.reader');if(!el)return;el.dataset.mode=settings.mode;const themes={paper:['#f8f4e9','#383d34'],light:['#fffefa','#303930'],green:['#e4ecde','#344a37'],dark:['#202723','#c0c8b9']};const [bg,ink]=themes[settings.theme]||themes.paper;el.style.cssText=`--read-bg:${bg};--read-ink:${ink};--read-size:${settings.fontSize}px;--read-line:${settings.lineHeight};--read-width:${settings.width}px;--read-font:${settings.font==='sans'?'"Microsoft YaHei",system-ui':'ReadingSerif,"SimSun"'};--brightness:${settings.brightness/100}`;}
let pagination=null,readerResizeObserver=null,chapterTurning=false;
let chapterLoad=null,readerNavigation=0;
const loadOnlineChapter=createOnlineChapterLoader((chapter,selector)=>getChapter(fetchPage,chapter,selector));
const chapterPrefetch=createChapterPrefetcher({load:loadOnlineChapter,
  shouldRun:book=>books.includes(book)&&active===book.id&&!document.hidden&&!jobBusy&&isChapterLoaded(book.chapters[book.position.chapter]),
  persist:async book=>{if(books.includes(book)){await storage.save(book);if(active===book.id)updateReaderDownload();}},
  onError:error=>console.warn('Chapter prefetch paused:',error.message)
});
function resumeChapterPrefetch(){const book=current();if(book)chapterPrefetch.schedule(book,book.position.chapter);}

function chapterBody(book,chapter){
  if(isChapterLoaded(chapter)||!book.online)return readingParagraphs(chapter.text).map(p=>`<p>${e(p)}</p>`).join('');
  const failed=chapterLoad?.bookId===book.id&&chapterLoad?.url===chapter.url&&chapterLoad.error;
  return `<div class="online-chapter-state" role="status"><h2>${failed?'\u672c\u7ae0\u52a0\u8f7d\u5931\u8d25':'\u6b63\u5728\u52a0\u8f7d\u7ae0\u8282\u2026'}</h2><div>${failed?e(chapterLoad.error):'\u6309\u7ae0\u5728\u7ebf\u8bfb\u53d6\uff0c\u65e0\u9700\u6574\u672c\u4e0b\u8f7d'}</div>${failed?btn('retry-online','\u91cd\u8bd5','link','primary')+(chapterLoad.diagnostic?btn('chapter-failure-details','\u67e5\u770b\u5931\u8d25\u9875\u9762','search'):'' ):''}</div>`;
}
function renderReader(pageEntry=0){
  document.body.classList.add('is-reading');
  const b=current();if(!b){active=null;render();return;}readerReady=false;const c=b.chapters[b.position.chapter];
  app.innerHTML=`<section class="reader"><div class="reader-mini-head">${ib('exit-reader','返回书库','back')}<span class="reader-mini-title">${e(c.title)}</span></div><div class="reader-mini-foot"><span id="mini-progress">已读 ${bookProgress(b)}%</span><time id="reader-clock">${readerClock()}</time><span class="reader-battery" id="reader-battery" aria-label="电量未知"><span class="battery-icon" aria-hidden="true"><i></i></span><span id="reader-battery-value">—</span></span></div><header class="reader-head">${ib('exit-reader','返回书架','back')}<span class="separator"></span><span class="book-name grow">${e(b.title)}</span><div class="reader-tools">${ib('toc','目录','list')}${ib('search-book','全文搜索','search')}${ib('add-mark','添加书签','bookmark')}${ib('add-note','摘录与笔记','note')}${ib('tts','开始 / 停止朗读','audio')}${ib('reader-settings','阅读设置','settings')}${ib('fullscreen','全屏','full')}</div></header><main class="reader-scroll" id="reader-scroll" tabindex="0" aria-label="阅读正文"><div class="reader-pages"><div class="eyebrow" id="reader-chapter-meta">${b.position.chapter+1} / ${b.chapters.length} · ${e(b.author)}</div><h1 class="chapter-heading">${e(c.title)}</h1><article class="reader-text">${chapterBody(b,c)}</article><div class="reader-end row between">${btn('prev-chapter','上一章','back','secondary',b.position.chapter===0?'disabled':'')}${btn('next-chapter',b.position.chapter===b.chapters.length-1?'已是最后一章':'下一章','arrow','secondary',b.position.chapter===b.chapters.length-1?'disabled':'')}</div></div></main><footer class="reader-foot">${btn('prev-chapter','上一章',null,'chapter-nav',b.position.chapter===0?'disabled':'')}<span id="reader-chapter-number">${b.position.chapter+1} / ${b.chapters.length} 章</span><input id="chapter-progress" type="range" min="0" max="100" value="${Math.round(b.position.ratio*100)}" aria-label="本章阅读进度"><span class="page-info" id="progress-label">已读 ${bookProgress(b)}%</span>${btn('next-chapter','下一章',null,'chapter-nav',b.position.chapter===b.chapters.length-1?'disabled':'')}</footer></section>`;
  applyReaderSettings();renderTaskbar();updateFullscreenButton();updateReaderStatus();const scroller=document.querySelector('#reader-scroll');
  requestAnimationFrame(()=>{if(!scroller.isConnected||active!==b.id)return;pagination=new ReaderPagination(scroller);pagination.layout(b.position.ratio);pagination.animateEntry(pageEntry);readerReady=isChapterLoaded(c)||!b.online;readerResizeObserver?.disconnect();let lastWidth=scroller.clientWidth,lastHeight=scroller.clientHeight;readerResizeObserver=new ResizeObserver(()=>{if(scroller.clientWidth===lastWidth&&scroller.clientHeight===lastHeight)return;lastWidth=scroller.clientWidth;lastHeight=scroller.clientHeight;if(pagination?.viewport===scroller&&readerReady){const ratio=current()?.position.ratio||0;pagination.layout(ratio);}});readerResizeObserver.observe(scroller);});
  scroller.addEventListener('scroll',()=>{if(!readerReady||document.hidden||!scroller.isConnected)return;updatePosition();clearTimeout(saveTimer);saveTimer=setTimeout(()=>persist(b).catch(()=>{}),300);},{passive:true});
}
function updatePosition(){const b=current(),el=document.querySelector('#reader-scroll');if(!b||!el||!readerReady)return;const max=el.scrollHeight-el.clientHeight;b.position.ratio=pagination?.enabled?pagination.ratio:(max>0?Math.min(1,Math.max(0,el.scrollTop/max)):1);b.lastReadAt=Date.now();const slider=document.querySelector('#chapter-progress');if(slider)slider.value=Math.round(b.position.ratio*100);const mini=document.querySelector('#mini-progress');if(mini)mini.textContent=`\u5df2\u8bfb ${bookProgress(b)}%`;const label=document.querySelector('#progress-label');if(label)label.textContent=`已读 ${bookProgress(b)}%`;}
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
  try{for(;index<paras.length;index++){if(!speaking||generation!==speechGeneration)return;const paragraph=paras[index];pagination?.reveal(paragraph);updatePosition();for(const chunk of paragraph.textContent.match(/[\s\S]{1,160}/g)||[]){if(!speaking||generation!==speechGeneration)return;await narrate(chunk,Number(settings.ttsRate));}}if(generation===speechGeneration){stopSpeech();toast('本章朗读结束');}}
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
    catalog=parsed;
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
  ...bookstore.actions,
  ...background.actions,...lan.actions,...cloud.actions,
  async nav(el){readerNavigation++;chapterPrefetch.stop();await flushPosition();stopSpeech();active=null;page=el.dataset.page;render();},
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
  async 'jump-mark'(el){const b=books.find(b=>b.id===el.dataset.id),mark=b.bookmarks.find(m=>m.id===el.dataset.mark);await openBook(b.id,{chapter:mark.chapter,ratio:mark.ratio});},
  async 'delete-mark'(el){const b=books.find(b=>b.id===el.dataset.id);await recordDelete('bookmark:'+el.dataset.mark);b.bookmarks=b.bookmarks.filter(m=>m.id!==el.dataset.mark);await persist(b);renderNotes();},
  async 'jump-note'(el){const b=books.find(b=>b.id===el.dataset.id),note=b.notes.find(n=>n.id===el.dataset.note);await openBook(b.id,{chapter:note.chapter,ratio:note.ratio});},
  async 'delete-note'(el){const b=books.find(b=>b.id===el.dataset.id);await recordDelete('note:'+el.dataset.note);b.notes=b.notes.filter(n=>n.id!==el.dataset.note);await persist(b);renderNotes();},
  'reader-settings'(){showDialog('阅读设置',readingOptions(),btn('close-dialog','完成','check','primary'));},
  'search-book'(){showDialog('全文搜索',`<div class="input-row"><input id="book-search" placeholder="搜索书中内容…" value="${e(searchTerm)}" aria-label="全文搜索关键字">${btn('run-search','搜索','search','primary')}</div><p class="help">${current()?.online?'\u5728\u7ebf\u4e66\u7c4d\u4ec5\u641c\u7d22\u5df2\u52a0\u8f7d\u7684\u7ae0\u8282':''}</p><div id="search-results" class="dialog-list"></div>`);document.querySelector('#book-search').focus();},
  'run-search'(){const term=document.querySelector('#book-search').value.trim();searchTerm=term;if(!term)return;const b=current(),results=[];let total=0;for(let i=0;i<b.chapters.length;i++){const c=b.chapters[i];let from=0,at;while((at=c.text.toLowerCase().indexOf(term.toLowerCase(),from))!==-1){total++;if(results.length<100)results.push({chapter:i,at,excerpt:c.text.slice(Math.max(0,at-30),at+term.length+60)});from=at+term.length;}}document.querySelector('#search-results').innerHTML=`<p class="help">找到 ${total} 处${total>100?'，显示前 100 处':''}</p>`+results.map(r=>`<button data-action="jump-result" data-chapter="${r.chapter}" data-source="${e(b.chapters[r.chapter].url||'')}" data-at="${r.at}">${e(b.chapters[r.chapter].title)}<div class="result-excerpt">…${e(r.excerpt)}…</div></button>`).join('');},
  async 'jump-result'(el){const at=Number(el.dataset.at);closeDialog();if(!await openBook(active,{chapter:resolveChapter(current(),el),ratio:0}))return;requestAnimationFrame(()=>{let from=0;const raw=current().chapters[current().position.chapter].text;for(const p of document.querySelectorAll('.reader-text p')){const text=p.textContent,start=raw.indexOf(text,from);from=start+text.length;if(start<=at&&at<from){const idx=at-start;p.innerHTML=e(text.slice(0,idx))+'<mark>'+e(text.slice(idx,idx+searchTerm.length))+'</mark>'+e(text.slice(idx+searchTerm.length));pagination?.layout(0);pagination?.reveal(p.querySelector('mark')||p);updatePosition();break;}}});},
  tts:toggleSpeech,
  async fullscreen(){readerControlsVisible=!readerControlsVisible;updateFullscreenButton();},
  'book-menu'(el){const b=books.find(b=>b.id===el.dataset.id);showDialog(b.title,`<p class="muted small">${e(b.author)} · ${b.chapters.length} 章</p><div class="menu-actions">${btn('read','开始阅读','book','secondary',`data-id="${b.id}"`)}${btn('favorite',b.favorite?'取消收藏':'加入收藏','star','secondary',`data-id="${b.id}"`)}${btn('export-txt',b.online?'导出已加载 TXT':'导出 TXT','download','secondary',`data-id="${b.id}"`)}${btn('export-epub',b.online?'导出已加载 EPUB':'导出 EPUB','download','secondary',`data-id="${b.id}"`)}${btn('delete-book','删除书籍','trash','danger',`data-id="${b.id}"`)}</div>`);},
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
  'task-details'(){if(!draft)return;showDialog('后台抓取任务',`<p>${e(draft.catalog.title)}</p><div class="job-state" id="task-dialog-status"></div><div class="row wrap">${btn('toggle-download',jobBusy?'暂停抓取':'继续抓取 / 重试失败','','secondary','id="task-dialog-toggle"')}${btn('read-downloading','阅读已缓存章节','book','primary',draft.bookId?'':'disabled')}${btn('open-download-page','打开抓取页面','link')}</div><p class="help">阅读或切换页面时任务继续运行。新章节会自动追加，不会重新打开正文。</p>`);dialog.dataset.kind='task';renderTaskbar();},
  'toggle-download'(){if(jobBusy){jobStop=true;setJob('正在暂停，当前网络请求结束后将保存进度…');return;}return download();},
  async 'open-download-page'(){readerNavigation++;chapterPrefetch.stop();await flushPosition();stopSpeech();active=null;page='online';closeDialog();render();},
  'dismiss-task'(){taskNotice.hide();},
  'inspect-failure'(){if(!lastFailure)return;showDialog('抓取失败页面诊断',`<p class="small" style="overflow-wrap:anywhere">${e(lastFailure.url)}</p><p>页面标题：${e(lastFailure.title||'无标题')}<br>网页长度：${lastFailure.htmlLength||0} 字符</p><label>返回页面的文字摘要</label><div class="job-state">${e(lastFailure.preview||'没有可读文字')}</div><label>页面容器标识</label><div class="job-state">${e((lastFailure.containers||[]).join('\n')||'没有 id / class 容器')}</div>`,btn('export-failure','导出失败页面（TXT）','download','primary'));},
  async 'export-failure'(){if(!lastFailure)return;const {html,...info}=lastFailure;await saveFile('拾页-失败页面诊断.txt',JSON.stringify(info,null,2)+'\n\n----- 原始网页 HTML（仅供诊断，不执行脚本）-----\n'+html);toast('诊断文件已导出');},
  async 'discard-draft'(){if(jobBusy||jobPromise)return;await publishChain;draft=null;catalog=null;taskNotice.hide();await storage.set('draft',null);jobMessage='任务已清除，书架中的书籍不受影响。';renderOnline();},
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
document.addEventListener('input',event=>{const el=event.target;if(el.id==='source-url')onlineUrl=el.value;if(el.id==='catalog-selector')selectors.catalog=el.value;if(el.id==='content-selector')selectors.content=el.value;if(el.id==='library-query'){query=el.value;document.querySelector('#cards').innerHTML=libraryCards();}if(el.id==='chapter-progress'){pagination?.layout(Number(el.value)/100);updatePosition();clearTimeout(saveTimer);saveTimer=setTimeout(()=>persist(current()).catch(report),300);}if(el.dataset.setting){const numeric=['fontSize','lineHeight','width','brightness','ttsRate'];settings[el.dataset.setting]=numeric.includes(el.dataset.setting)?Number(el.value):el.value;settings=sanitizeSettings(settings);storage.set('settings',settings).catch(report);const label=document.querySelector('#font-size-value');if(label)label.textContent=settings.fontSize;const b=current(),ratio=b?.position.ratio;readerReady=false;applyReaderSettings();requestAnimationFrame(()=>{const scroller=document.querySelector('#reader-scroll');if(scroller)pagination?.layout(ratio);readerReady=true;});}});
document.addEventListener('change',event=>{if(event.target.id==='sort'){sort=event.target.value;document.querySelector('#cards').innerHTML=libraryCards();}});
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
document.querySelector('#backup-input').addEventListener('change',async event=>{try{const file=event.target.files[0];if(!file)return;if(file.size>128*1024*1024)throw new Error('备份超过 128 MB');const payload=validateBackup(JSON.parse(await file.text()));if(books.some(b=>payload.books.some(item=>item.id===b.id))&&!confirm('备份包含已存在的书籍，将覆盖这些书籍的正文、进度和笔记。是否继续？'))return;await storage.merge(payload.books);await bookstore.replaceSources(payload.bookSources);settings=sanitizeSettings(payload.settings);minutes=Math.max(minutes,Number(payload.minutes)||0);await storage.set('settings',settings);await storage.set('minutes',minutes);books=await storage.all();render();toast('备份已恢复');}catch(err){report(err);}finally{event.target.value='';}});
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
  if(reader)applyReaderControls(reader,readerControlsVisible);
  document.body.classList.toggle('is-immersive',!!reader&&!readerControlsVisible);
}
window.bookReaderBack=()=>{
  if(dialog.open){dialog.close();return true;}
  if(!active)return false;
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
