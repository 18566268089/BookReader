import {escapeHtml as e} from './core.mjs';
import {normalizeBookSource,searchBookSources} from './book-sources.mjs';
import {SearchPageCache} from './search-page-cache.mjs';

export function createBookstore({storage,fetchPage,getCatalog,shell,heading,showDialog,closeDialog,toast,isVisible,onImport,recordDelete,parseSearchPage}){
  let sources=[],keyword='',results=[],statuses=[],busy=false,generation=0;
  let searchPages=new SearchPageCache();
  const importing=new Set(),importErrors=new Map();
  const button=(action,label,attrs='',cls='secondary')=>`<button class="${cls}" data-action="store-${action}" ${attrs}>${label}</button>`;
  const refresh=()=>{if(isVisible())render();};
  function render(){
    shell(heading('书城','优先搜索你添加的书源，找到后加入书库或直接在线阅读。')+`
      <section class="panel"><div class="input-row"><input id="store-query" type="search" value="${e(keyword)}" placeholder="输入书名或作者" aria-label="搜索书名或作者">${button('search',busy?'重新搜索':'搜索书籍','','primary')}${busy?button('stop','停止'):''}</div><p class="help">${sources.filter(s=>s.enabled).length} 个已启用书源 · 按下方书源顺序显示结果，不使用公共搜索引擎。</p></section>
      <section id="store-results">${resultMarkup()}</section>
      <section class="panel"><div class="row between wrap"><h2>我的书源</h2>${button('add','添加书源','','primary')}</div><p class="help">填写静态小说网站链接即可尝试识别搜索入口，也可补充搜索链接和解析规则。上移、下移可调整优先级。</p>
      ${sources.length?sources.map((source,i)=>`<div class="store-source"><div class="grow"><strong>${e(source.name)}</strong> <span class="badge">${source.enabled?'已启用':'已停用'}</span><div class="help">${e(source.url)}</div></div><div class="row wrap">${button('edit','编辑',`data-id="${source.id}"`)}${button('toggle',source.enabled?'停用':'启用',`data-id="${source.id}"`)}${button('up','↑',`data-id="${source.id}" aria-label="上移书源" ${i===0?'disabled':''}`)}${button('down','↓',`data-id="${source.id}" aria-label="下移书源" ${i===sources.length-1?'disabled':''}`)}${button('delete','删除',`data-id="${source.id}"`,'danger')}</div></div>`).join(''):'<div class="empty"><h3>先添加一个书源</h3><p>书源是你希望搜索和阅读的小说网站。</p></div>'}</section>`);
  }
  function resultMarkup(){
    if(!keyword)return '<div class="panel"><p>添加书源后，输入书名或作者开始搜索。</p></div>';
    return `<section class="panel"><h2>${busy?'正在搜索…':`搜索结果 · ${results.length} 本`}</h2>
      <div class="store-status">${statuses.map(s=>`<p class="help ${s.state==='error'?'error-text':''}">${e(s.sourceName)}：${e(s.message||(s.state==='searching'?'正在搜索…':'等待搜索'))}</p>`).join('')}</div>
      ${results.map(book=>{const key=book.sourceId+':'+book.url,attrs=`data-source="${book.sourceId}" data-url="${e(book.url)}" ${importing.has(key)?'disabled':''}`;
        return `<article class="store-book"><div class="grow"><h3>${e(book.title)}</h3><p class="help">${e(book.author||'作者待目录解析')} · ${e(book.sourceName)}</p>${importErrors.has(key)?`<p class="error-text small">${e(importErrors.get(key))}</p>`:''}</div><div class="row wrap">${button('import',importing.has(key)?'正在解析…':'加入书库',attrs)}${button('read','在线阅读',attrs,'primary')}</div></article>`;}).join('')}
      ${!busy&&!results.length?'<p class="help">暂无匹配结果。可换个关键词，或编辑书源的搜索入口及结果选择器。</p>':''}</section>`;
  }
  function updateResults(){const el=document.querySelector('#store-results');if(isVisible()&&el)el.innerHTML=resultMarkup();}
  function edit(source={}){
    showDialog(source.id?'编辑书源':'添加书源',`<input id="store-source-id" type="hidden" value="${e(source.id||'')}"><label for="store-source-name">书源名称（可选）</label><input id="store-source-name" value="${e(source.name||'')}" placeholder="例如：我的小说站"><label for="store-source-url">网站链接</label><input id="store-source-url" type="url" value="${e(source.url||'')}" placeholder="https://example.com/"><details><summary>高级设置 · 搜索和解析规则</summary><label for="store-source-search">搜索链接（可选，GET）</label><input id="store-source-search" value="${e(source.searchUrl||'')}" placeholder="/search?keyword={keyword}"><p class="help">用 {keyword} 代表书名或作者。不填时自动识别网页中的 GET 搜索表单，或匹配该页面的书籍链接。动态搜索、登录或验证码页面暂不支持。</p>${[['result','搜索结果 CSS 选择器（链接或书籍卡片）'],['catalog','目录 CSS 选择器'],['content','正文 CSS 选择器']].map(([key,label])=>`<label for="store-source-${key}">${label}</label><input id="store-source-${key}" value="${e(source.selectors?.[key]||'')}" placeholder="留空自动识别">`).join('')}</details>`,button('save','保存书源','','primary'));
  }
  async function changed(){generation++;busy=false;results=[];statuses=[];await storage.set('bookSources',sources);refresh();}
  async function search(){
    const query=document.querySelector('#store-query')?.value.trim()||'';
    if(!query){toast('请输入书名或作者');return;}
    if(query.length>100){toast('搜索关键词请控制在 100 个字以内');return;}
    if(!sources.some(s=>s.enabled)){toast('请先添加并启用书源');return;}
    keyword=query;busy=true;results=[];statuses=[];importErrors.clear();const token=++generation;
    const pages=new SearchPageCache();searchPages=pages;refresh();
    try{
      const state=await searchBookSources(sources,query,{fetchPage:async url=>{const response=await fetchPage(url);if(token===generation)pages.remember(url,response);return response;},parsePage:parseSearchPage,shouldStop:()=>token!==generation,
        onUpdate:state=>{if(token===generation){results=state.results;statuses=state.statuses;updateResults();}}});
      if(token===generation){results=state.results;statuses=state.statuses;}
    }finally{if(token===generation){busy=false;refresh();}}
  }
  async function importBook(el,read){
    const source=sources.find(s=>s.id===el.dataset.source),book=results.find(b=>b.sourceId===el.dataset.source&&b.url===el.dataset.url);
    if(!source||!book)return;const key=source.id+':'+book.url;if(importing.has(key))return;
    importing.add(key);importErrors.delete(key);updateResults();
    try{
      const pages=searchPages;
      const catalog=await getCatalog(url=>pages.fetch(url,fetchPage),book.url,source.selectors.catalog);
      await onImport(catalog,source,read&&isVisible());
    }catch(error){importErrors.set(key,error.message);}
    finally{importing.delete(key);updateResults();}
  }
  return {
    render,get sources(){return sources;},
    async load(){const saved=await storage.get('bookSources');if(Array.isArray(saved))sources=saved.map(normalizeBookSource);},
    async replaceSources(saved){if(saved!==undefined){sources=saved.map(normalizeBookSource);await changed();}},
    actions:{
      'store-search':search,'store-stop'(){generation++;busy=false;refresh();},
      'store-add':()=>edit(), 'store-edit':el=>edit(sources.find(s=>s.id===el.dataset.id)),
      async 'store-save'(){
        const value=id=>document.querySelector('#store-source-'+id).value;
        const existing=sources.find(s=>s.id===value('id'));
        const source=normalizeBookSource({id:existing?.id,name:value('name'),url:value('url'),searchUrl:value('search'),enabled:existing?.enabled,
          selectors:Object.fromEntries(['result','catalog','content'].map(key=>[key,value(key)]))});
        for(const selector of Object.values(source.selectors))if(selector)document.querySelector(selector);
        source.updatedAt=Date.now();
        if(existing)sources=sources.map(s=>s.id===source.id?source:s);else sources.push(source);
        await changed();closeDialog();toast('书源已保存');
      },
      async 'store-toggle'(el){sources=sources.map(s=>s.id===el.dataset.id?{...s,enabled:!s.enabled,updatedAt:Date.now()}:s);await changed();},
      async 'store-delete'(el){const item=sources.find(s=>s.id===el.dataset.id);if(item)await recordDelete?.('source:'+item.url);sources=sources.filter(s=>s.id!==el.dataset.id);await changed();},
      async 'store-up'(el){const at=sources.findIndex(s=>s.id===el.dataset.id);if(at>0){[sources[at-1],sources[at]]=[sources[at],sources[at-1]];await changed();}},
      async 'store-down'(el){const at=sources.findIndex(s=>s.id===el.dataset.id);if(at>=0&&at<sources.length-1){[sources[at],sources[at+1]]=[sources[at+1],sources[at]];await changed();}},
      'store-import':el=>importBook(el,false),'store-read':el=>importBook(el,true)
    }
  };
}
