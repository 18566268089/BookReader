import {escapeHtml as e} from './core.mjs';
import {normalizeBookSource,searchBookSources} from './book-sources.mjs';
import {SearchPageCache} from './search-page-cache.mjs';
import {sourceManager} from './source-manager.mjs';
import {sourceDialogs} from './source-dialogs.mjs';
import {legadoCatalog,sourceLimit} from './legado.mjs';
import {icon,cover,searchBox,ib,btn} from './ui.mjs';

// Require a second title for the very same book. A real title may start with 万字.
const hasWordCountPrefix=(title,clean)=>!!clean&&/^万字/.test(title)&&title.slice(2).trim()===clean;

export function createBookstore({storage,getBooks=()=>[],fetchPage,getCatalog,shell,heading,showDialog,closeDialog,toast,isVisible,onImport,recordDelete,parseSearchPage}){
  let sources=[],keyword='',results=[],statuses=[],busy=false,generation=0;
  let searchPages=new SearchPageCache();
  const importing=new Set(),importErrors=new Map();
  const button=(action,label,attrs='',cls='secondary')=>`<button class="${cls}" data-action="store-${action}" ${attrs}>${label}</button>`;
  const refresh=()=>{if(isVisible())render();};
  const manager=sourceManager({storage,getSources:()=>sources,save:changed,refresh,showDialog,toast,fetchPage});
  const importRules=sourceDialogs({getSources:()=>sources,save:changed,showDialog,closeDialog,toast,fetchPage});
  const recommended=btn('source-picks','推荐书源','book','secondary wide');
  const importButton=btn('source-open','导入阅读书源','download','secondary wide');
  let managing=false,recent=[];
  function render(){
    const enabled=sources.filter(s=>s.enabled).length;
    const add=button('add',icon('plus')+'添加书源','','primary');
    const manage=button('manage',icon('settings')+'管理书源','','link-btn');
    shell(heading(managing?ib('store-manage','返回','back')+'管理书源':'书城',managing?add:`<span class="mobile">${manage}</span><span class="desktop">${add}</span>`)+`
      <div class="store-layout ${managing?'managing':''}"><div class="store-search">
        <div class="input-row">${searchBox('store-query',keyword,'搜索书名或作者')}${busy?button('stop','停止'):button('search','搜索','','primary')}</div>
        <section id="store-results">${resultMarkup()}</section></div>
        <section class="panel sources"><div class="row between"><h2>我的书源</h2><small>${enabled} 个已启用</small></div>
          <p class="help">${managing?'可调整优先级，自动排序可在书源检测中关闭。':'导入后可检测搜索、目录和首章。'}</p>
          <div class="source-tools">${recommended}${importButton}
            ${btn('source-feeds','书源订阅','sync')}${btn('source-health','书源检测','check')}</div>
          ${(managing?sources:manager.order(sources)).map((source,i)=>{
            const attrs=`data-id="${e(source.id)}"`;
            const move=(name,label,disabled)=>button(name,icon(name==='up'?'back':'right'),`${attrs} title="${label}" aria-label="${label}" ${disabled?'disabled':''}`,'icon-btn move');
            return `<div class="store-source">
              <div class="row">${icon('book')}${button('edit',`<strong>${e(source.name)}</strong><small>${source.legado?'阅读 3.0 · ':''}${managing?e(source.url):source.enabled?'已启用':'已停用'}</small>${manager.summary(source)?`<small class="probe-label">${e(manager.summary(source))}</small>`:''}`,attrs,'grow source-name')}
              ${button('toggle','',`${attrs} role="switch" aria-label="启用 ${e(source.name)}" aria-checked="${source.enabled}"`,'toggle')}</div>
              ${managing?`<div class="row">${button('edit','编辑',attrs,'link-btn grow')}${move('up','上移书源',i===0)}${move('down','下移书源',i===sources.length-1)}${button('delete',icon('trash'),attrs+' aria-label="删除书源"','icon-btn error-text')}</div>`:''}
            </div>`;
          }).join('')||'<p>添加静态小说网站，自动识别搜索入口。</p>'}
          ${managing?'':manage}</section></div>`);
  }
  function resultMarkup(){
    if(!sources.some(s=>s.enabled))return `<div class="empty"><div class="store-emblem">${icon('store')}</div><h2>${sources.length?'请先启用书源':'先添加一个书源'}</h2>
      <p>添加你常用的小说网站，再搜索书名或作者。</p>
      ${sources.length?button('manage','管理书源','','primary'):button('add','添加书源','','primary')}<div class="mobile">${recommended}${importButton}</div></div>`;
    if(!keyword)return `<div class="recent"><div class="row between"><h3>最近搜索</h3>${recent.length?ib('store-clear','清空最近搜索','trash'):''}</div>
      <div class="row wrap">${recent.map((s,i)=>button('recent',e(s),`data-index="${i}"`)).join('')||'<small>输入书名或作者，开始搜索。</small>'}</div></div>`;
    const shelf=new Set(getBooks().filter(book=>!book.offShelf).map(book=>book.sourceUrl));
    return `<section><div class="row between store-results-head"><h3>${busy?'正在搜索…':`搜索结果 · ${results.length} 本`}</h3>
      ${button('status',`书源搜索状态 · ${statuses.length||sources.filter(s=>s.enabled).length}${icon('down')}`,'aria-haspopup="dialog"','store-status')}</div>
      ${results.map(book=>{
        const key=book.sourceId+':'+book.url,added=shelf.has(book.url),pending=importing.has(book.url);
        const attrs=`data-source="${book.sourceId}" data-url="${e(book.url)}"`;
        const label=added?'已在书架':'加入书架';
        const add=button('import',icon(pending?'clock':added?'check':'plus')+label,
          `${attrs} aria-pressed="${added}" title="${added?'移出书架':'加入书架'}" ${pending?'disabled aria-busy="true"':''}`,
          'secondary shelf-toggle');
        return `<article class="store-book">${cover(book)}<div class="grow"><h3>${e(book.title)}</h3><p class="help">${e(book.author||'作者待目录解析')} · ${e(book.sourceName)}</p>${importErrors.has(key)?`<p class="error-text small">${e(importErrors.get(key))}</p>`:''}</div><div class="row wrap">${add}${button('read','在线阅读',attrs+(pending?' disabled':''),'primary')}</div></article>`;}).join('')}
      ${!busy&&!results.length?'<p class="help">暂无匹配结果。可换个关键词，或编辑书源的搜索入口及结果选择器。</p>':''}</section>`;
  }
  function statusMarkup(){
    return statuses.map(s=>`<div class="source-status ${s.state==='error'?'error-text':''}">
      ${icon(s.state==='error'?'alert':s.state==='done'?'check':'clock')}
      <div class="grow"><strong>${e(s.sourceName)}</strong><p>${e(s.message||(s.state==='searching'?'正在搜索…':'等待搜索'))}</p></div>
    </div>`).join('')||'<p>暂无搜索状态</p>';
  }
  function updateResults(){
    const el=document.querySelector('#store-results');
    if(isVisible()&&el)el.innerHTML=resultMarkup();
    const list=document.querySelector('#dialog[open] #store-status-list');
    if(list)list.innerHTML=statusMarkup();
  }
  function edit(source={}){
    if(source.legado)return importRules.edit(source);
    showDialog(source.id?'编辑书源':'添加书源',`<input id="store-source-id" type="hidden" value="${e(source.id||'')}"><label for="store-source-name">书源名称（可选）</label><input id="store-source-name" value="${e(source.name||'')}" placeholder="例如：我的小说站"><label for="store-source-url">网站链接</label><input id="store-source-url" type="url" value="${e(source.url||'')}" placeholder="https://example.com/"><details><summary>高级设置 · 搜索和解析规则</summary><label for="store-source-search">自定义 GET 搜索链接（可选）</label><input id="store-source-search" value="${e(source.searchUrl||'')}" placeholder="/search?keyword={keyword}"><p class="help">用 {keyword} 代表书名或作者。留空自动识别站内 GET 或 POST 搜索表单，也可匹配本页书籍链接。动态搜索、登录或验证码页面暂不支持。</p>${[['result','搜索结果 CSS 选择器（链接或书籍卡片）'],['catalog','目录 CSS 选择器'],['content','正文 CSS 选择器']].map(([key,label])=>`<label for="store-source-${key}">${label}</label><input id="store-source-${key}" value="${e(source.selectors?.[key]||'')}" placeholder="留空自动识别">`).join('')}</details>`,button('save','保存书源','','primary'));
  }
  async function changed(next=sources){
    const before=sources;
    await storage.set('bookSources',next);
    await manager.revised(before,next);
    generation++;busy=false;sources=next;keyword='';results=[];statuses=[];refresh();
  }
  async function repairTitles(hits){
    const titles=new Map(hits.map(hit=>[hit.url,hit.title]));
    const fixes=getBooks().filter(book=>book.online&&hasWordCountPrefix(book.title,titles.get(book.sourceUrl)));
    await Promise.all(fixes.map(async book=>{
      const original=book.title;
      book.title=titles.get(book.sourceUrl);
      try{await storage.save(book);}
      catch(error){book.title=original;toast('书名修正未保存：'+error.message);}
    }));
  }
  async function search(){
    const query=document.querySelector('#store-query')?.value.trim()||'';
    if(!query){toast('请输入书名或作者');return;}
    if(query.length>100){toast('搜索关键词请控制在 100 个字以内');return;}
    if(!sources.some(s=>s.enabled)){toast('请先添加并启用书源');return;}
    recent=[query,...recent.filter(s=>s!==query)].slice(0,8);
    try{localStorage.setItem('store-recent',JSON.stringify(recent));}catch{}
    keyword=query;busy=true;results=[];statuses=[];importErrors.clear();const token=++generation;
    const pages=new SearchPageCache();searchPages=pages;refresh();
    try{
      const state=await searchBookSources(manager.order(sources),query,{fetchPage:async (url,search)=>{
        const response=await fetchPage(url,search);
        if(token===generation&&(!search||(response.url&&response.url!==url)))pages.remember(search?response.url:url,response);
        return response;
      },parsePage:parseSearchPage,shouldStop:()=>token!==generation,
        onUpdate:state=>{if(token===generation){results=state.results;statuses=state.statuses;updateResults();}}});
      if(token===generation){results=state.results;statuses=state.statuses;await repairTitles(results);}
    }finally{if(token===generation){busy=false;refresh();}}
  }
  async function importBook(el,read){
    const source=sources.find(s=>s.id===el.dataset.source),book=results.find(b=>b.sourceId===el.dataset.source&&b.url===el.dataset.url);
    if(!source||!book||importing.has(book.url))return;
    const existing=getBooks().find(b=>b.sourceUrl===book.url);
    const remove=el.getAttribute?.('aria-pressed')==='true';
    if(!read&&remove!==!!(existing&&!existing.offShelf))return;
    const key=source.id+':'+book.url;
    importing.add(book.url);importErrors.delete(key);updateResults();
    try{
      if(!read&&existing){
        const change={offShelf:remove,shelfChangedAt:Date.now()};
        await storage.save({...existing,...change});
        Object.assign(existing,change);
        toast(remove?'已移出书架，保留阅读记录':'已加入书架');
        return;
      }
      const pages=searchPages;
      const fetchCached=url=>pages.fetch(url,fetchPage);
      const catalog=source.legado?await legadoCatalog(fetchCached,book,source):await getCatalog(fetchCached,book.url,source.selectors.catalog);
      if(hasWordCountPrefix(catalog.title,book.title))catalog.title=book.title;
      await onImport(catalog,source,read&&isVisible());
    }catch(error){importErrors.set(key,error.message);}
    finally{importing.delete(book.url);updateResults();}
  }
  return {
    resetSearch(){
      if(!keyword)return;
      generation++;busy=false;keyword='';results=[];statuses=[];
      render();document.querySelector('#store-query')?.focus();
    },
    render,get sources(){return sources;},get ordered(){return manager.order(sources);},
    get maintaining(){return manager.busy;},tick:manager.tick,
    back(){if(!managing)return false;managing=false;render();return true;},
    async load(){try{const values=JSON.parse(localStorage.getItem('store-recent'));if(Array.isArray(values))recent=values.filter(s=>typeof s==='string').slice(0,8);}catch{}
      await manager.load();const saved=await storage.get('bookSources');if(Array.isArray(saved))sources=saved.map(normalizeBookSource);},
    async replaceSources(saved){if(saved!==undefined){sources=saved.map(normalizeBookSource);await changed();}},
    actions:{
      ...importRules.actions,...manager.actions,
      'store-status'(){showDialog('书源搜索状态',`<div id="store-status-list" aria-live="polite">${statusMarkup()}</div>`);},
      'store-manage'(){managing=!managing;render();window.scrollTo(0,0);},
      'store-clear'(){recent=[];try{localStorage.removeItem('store-recent');}catch{}render();},
      'store-recent'(el){document.querySelector('#store-query').value=recent[Number(el.dataset.index)];return search();},
      'store-search':search,'store-stop'(){generation++;busy=false;refresh();},
      'store-add':()=>edit(), 'store-edit':el=>edit(sources.find(s=>s.id===el.dataset.id)),
      async 'store-save'(){
        const value=id=>document.querySelector('#store-source-'+id).value;
        const existing=sources.find(s=>s.id===value('id'));
        if(!existing&&sources.length>=sourceLimit)throw Error('最多保存 '+sourceLimit+' 个书源');
        const source=normalizeBookSource({id:existing?.id,name:value('name'),url:value('url'),searchUrl:value('search'),enabled:existing?.enabled,
          selectors:Object.fromEntries(['result','catalog','content'].map(key=>[key,value(key)]))});
        for(const selector of Object.values(source.selectors))if(selector)document.querySelector(selector);
        source.updatedAt=Date.now();
        await changed(existing?sources.map(s=>s.id===source.id?source:s):[...sources,source]);closeDialog();toast('书源已保存');
      },
      async 'store-toggle'(el){await changed(sources.map(s=>s.id===el.dataset.id?{...s,enabled:!s.enabled,updatedAt:Date.now()}:s));},
      async 'store-delete'(el){const item=sources.find(s=>s.id===el.dataset.id);if(item)await recordDelete?.('source:'+item.url);await changed(sources.filter(s=>s.id!==el.dataset.id));},
      async 'store-up'(el){const at=sources.findIndex(s=>s.id===el.dataset.id);if(at>0){[sources[at-1],sources[at]]=[sources[at],sources[at-1]];await changed();}},
      async 'store-down'(el){const at=sources.findIndex(s=>s.id===el.dataset.id);if(at>=0&&at<sources.length-1){[sources[at],sources[at+1]]=[sources[at+1],sources[at]];await changed();}},
      'store-import':el=>importBook(el,false),'store-read':el=>importBook(el,true)
    }
  };
}
