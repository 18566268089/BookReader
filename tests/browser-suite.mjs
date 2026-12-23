import '../web/app.mjs';
import {storage} from '../web/storage.mjs';
import {parseCatalog,parseChapter,getChapter,getCatalog} from '../web/scraper.mjs';
import {readEpub,writeEpub} from '../web/epub.mjs';
import {parseSourcePage} from '../web/book-sources.mjs';
import {picks} from '../web/source-picks.mjs';
import {normalizeLegado} from '../web/legado.mjs';
import {probeSource} from '../web/source-health.mjs';
const report=document.querySelector('#report'),results=[];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const assert=(condition,message='Assertion failed')=>{if(!condition)throw new Error(message);};
async function until(fn,timeout=6000){let elapsed=0;while(elapsed<timeout){if(await fn())return;await wait(50);elapsed+=50;}throw new Error('Timed out: '+fn);}
const click=s=>{const el=document.querySelector(s);assert(el,'Missing '+s);el.click();};
const ready=s=>until(()=>document.querySelector(s));
async function test(name,fn){await fn();results.push('PASS '+name);report.textContent=results.join('\n');}
const catalogHtml='<html><head><meta property="og:novel:book_name" content="测试小说"><meta property="og:novel:author" content="测试作者"></head><body><h1>测试小说</h1><div id="list"><a href="/book/3.html">第三章 星光</a><a href="/book/1.html">第一章 风起</a><a href="/book/2.html">第二章 河流</a><a href="/book/3.html">第三章 星光</a><a href="javascript:alert(1)">第四章 恶意</a><a href="https://evil.invalid/x">第五章 外站</a></div></body></html>';
const chapterHtml='<html><body><h1>第一章 风起</h1><div id="chaptercontent">风从河边吹来，树影摇晃。她推开门，把这一天的故事写在纸上。<br><br>河岸边的路很长，远处的灯还亮着。<script>window.chapterExecuted=true</script><div class="ads">恶意广告</div><br>请收藏本站，记住最新网址。</div><a href="1_2.html">下一页</a><a href="2.html">下一章</a></body></html>';
try{
  await ready('.book-card');
  await test('novel sources parse search results, direct catalogs and chapter text',async()=>{
    const title='山间来信',link='<a href="/book">'+title+'</a>';
    const chapter='<li><a href="/book/1">第一章 山间</a></li>';
    const text='山脚下的邮局开门了，邮递员把第一封信放进了绿色的邮袋。';
    const directory='<div id="list"><ul>'+chapter+'</ul></div>';
    const cases=[
      ['www.bqquge.org','<div class="itemtxt"><h3>'+link+'</h3></div>',directory,'<div class="con"><p>'+text+'</p></div>'],
      ['www.sudugu.cc','<div class="item"><div class="itemtxt"><h1><i>万字</i><a href="/book#dir">'+title+'</a></h1></div></div>'+directory,directory,'<div class="con">'+text+'</div>'],
      ['www.sudugu.cc','<div id="fengtui"><div class="itemtxt"><h3>'+link+'</h3></div></div>',directory,'<div class="con">'+text+'</div>'],
      ['www.biquge7.xyz','<div class="item_title"><div class="title">'+link+'</div></div>',
        '<div class="list"><ul>'+chapter+'</ul></div>','<div class="text">'+text+'</div>'],
      ['www.biquge8.xyz','<div class="w100"><a href="/book"><h2>'+title+'</h2></a></div>',
        '<div id="showbox1"><ul class="chapter_list">'+chapter+'</ul></div>','<div id="bodybox">'+text+'</div>']
    ];
    for(const [host,search,toc,body] of cases){
      const base='https://'+host,source=normalizeLegado(picks.find(p=>p.bookSourceUrl===base+'/'));
      const result=await probeSource(source,title,async url=>{
        if(url.includes(encodeURIComponent(title)))return {url:search.includes('#dir')?base+'/book':url,html:search};
        if(url===base+'/book')return {url,html:toc};
        if(url===base+'/book/1')return {url,html:body};
        throw Error('Unexpected URL '+url);
      });
      assert(result.ok&&result.title===title&&result.count===1,host+' '+result.message);
    }
  });
  await test('cloud settings and update controls are reachable without overflowing',async()=>{
    click('[data-page="settings"]');await ready('#cloud-repo');
    const visible=s=>document.querySelector(s)?.getBoundingClientRect().width>0;
    click('.pref-links [data-pref="cloud"]');await until(()=>visible('.cloud-home'));
    click('.cloud-home [data-pref="connection"]');await until(()=>visible('#cloud-token'));
    assert(!visible('#cloud-auto'),'backup options overlap credentials');
    click('[data-action="cloud-reveal"]');await until(()=>document.querySelector('#cloud-token').type==='text');
    click('[data-action="cloud-reveal"]');await until(()=>document.querySelector('#cloud-token').type==='password');
    assert(window.bookReaderBack()&&visible('.cloud-home'),'back must return to GitHub settings');
    click('.cloud-home [data-pref="options"]');await until(()=>visible('#cloud-includeBooks'));
    assert(!visible('#cloud-token'));
    window.bookReaderBack();
    if(window.innerWidth<=900)window.bookReaderBack();
    click('.pref-links [data-pref="updates"]');
    await until(()=>visible('#reader-updates [data-action="cloud-check"]'));
    assert(document.querySelector('#cloud-pass').type==='password');
    assert(document.querySelector('#cloud-token').type==='password');
    assert(!document.querySelector('#cloud-auto').checked);
    assert(document.documentElement.scrollWidth<=window.innerWidth,'settings overflow');
    click('[data-page="library"]');await ready('.book-card');
  });
  await test('mobile keeps sources in management only, desktop retains the side panel',async()=>{
    click('.nav-item[data-page="store"]');await ready('.store-layout');
    click('#store-results [data-action="store-add"]');await ready('#store-source-url');
    document.querySelector('#store-source-url').value='https://example.com/';
    click('[data-action="store-save"]');await ready('#store-results .recent');
    const visible=[...document.querySelectorAll('[data-action="store-manage"]')].filter(el=>el.offsetWidth);
    assert(visible.length===1,'Expected exactly one visible source manager');
    assert(visible[0].closest(innerWidth<=900?'.page-heading':'.sources'),'Wrong source manager placement');
    const panelVisible=()=>document.querySelector('.sources').getClientRects().length>0;
    assert(panelVisible()===(innerWidth>900),'Unexpected source panel on the search page');
    visible[0].click();await ready('.managing [data-action="store-delete"]');
    assert(panelVisible()&&document.querySelector('.sources [data-action="store-toggle"]').offsetWidth>0);
    click('.page-heading [data-action="store-manage"]');await ready('.store-layout:not(.managing)');
    assert(panelVisible()===(innerWidth>900),'Unexpected source panel after returning from management');
    click(innerWidth<=900?'.page-heading [data-action="store-manage"]':'.sources [data-action="store-manage"]');
    await ready('.managing [data-action="store-delete"]');
    click('[data-action="store-delete"]');await until(()=>!document.querySelector('.store-source'));
    click('.page-heading [data-action="store-manage"]');await ready('.store-layout:not(.managing)');
    click('.nav-item[data-page="library"]');await ready('.book-card');
  });
  await test('POST form search and live source status leave the results in place',async()=>{
    const previous=window.BookReaderNative,site='https://www.abcmoban.net/';
    const form='<header><form action="/search" method="POST"><input name="searchkey"><input type="hidden" name="action" value="search"><select name="type"><option value="title">书名</option></select><input type="radio" name="kind" value="book" checked><button type="submit" name="go" value="1">搜索</button></form></header>';
    const keyword='诡秘之主';
    let submit,finish;
    window.BookReaderNative={
      fetchPage(id,url){window.bookReaderNativeResult(id,{url,html:form});},
      postSearch(id,url,referer,body){
        submit={url,referer,params:new URLSearchParams(body)};
        finish=()=>window.bookReaderNativeResult(id,{url,html:Array.from({length:9},(_,i)=>'<article><a href="/book/'+i+'">'+keyword+' '+i+'</a></article>').join('')});
      }
    };
    try{
      click('.nav-item[data-page="store"]');await ready('#store-results [data-action="store-add"]');
      click('#store-results [data-action="store-add"]');await ready('#store-source-url');
      document.querySelector('#store-source-url').value=site;
      document.querySelector('#store-source-name').value='ABC小说';
      click('[data-action="store-save"]');await ready('.recent');
      document.querySelector('#store-query').value=keyword;
      click('[data-action="store-search"]');await until(()=>!!submit);
      assert(submit.url===site+'search'&&submit.referer===site);
      assert(submit.params.get('searchkey')===keyword&&submit.params.get('action')==='search');
      assert(submit.params.get('kind')==='book'&&submit.params.get('type')==='title'&&submit.params.get('go')==='1');
      click('.store-status');await ready('#dialog[open] #store-status-list');
      finish();await until(()=>document.querySelector('#store-status-list')?.textContent.includes('找到 9 本书'));
      click('[data-action="close-dialog"]');await until(()=>!document.querySelector('#dialog').open);
      const positions=()=>['.store-results-head h3','.store-status','.store-book'].map(selector=>{
        const {x,y}=document.querySelector(selector).getBoundingClientRect();return [x,y];
      });
      const before=JSON.stringify(positions());
      click('.store-status');await ready('#dialog[open] #store-status-list');
      assert(JSON.stringify(positions())===before,'Source status moved the header or results');
      click('[data-action="close-dialog"]');await until(()=>!document.querySelector('#dialog').open);
      assert(JSON.stringify(positions())===before,'Closing status moved results');
      click(innerWidth<=900?'.page-heading [data-action="store-manage"]':'.sources [data-action="store-manage"]');
      await ready('.managing [data-action="store-delete"]');click('[data-action="store-delete"]');
      await until(()=>!document.querySelector('.store-source'));
      click('.page-heading [data-action="store-manage"]');await ready('.store-layout:not(.managing)');
      click('.nav-item[data-page="library"]');await ready('.book-card');
    }finally{window.BookReaderNative=previous;}
  });
  await test('Legado file and link preview, CSS search, XPath catalog and chapter cache',async()=>{
    const previous=window.BookReaderNative,site='https://reader.example/';
    const source={bookSourceName:'测试书源',bookSourceUrl:site,searchUrl:'/search?q={{key}}&page={{page}}',
      ruleSearch:{bookList:'@css:.item',name:'tag.a.0@text',bookUrl:'tag.a.0@href',author:'class.by@text##作者：'},
      ruleBookInfo:{name:'h1@text',tocUrl:'#toc@href'},
      ruleToc:{chapterList:'@XPath://div[@id="chapters"]/a',chapterName:'text',chapterUrl:'href'},
      ruleContent:{content:'id.content@html'}};
    const pages={'/rules.json':JSON.stringify(source),
      '/search':'<div class="item"><a href="/book">长河</a><span class="by">作者：远山</span></div>',
      '/book':'<h1><em>万字</em>长河</h1><a id="toc" href="/list">目录</a>',
      '/list':'<div id="chapters"><a href="/one">第一章</a><a href="/two">第二章</a></div>',
      '/one':'<div id="content">河岸的风<br>故事开始<script>window.badSource=true</script></div>',
      '/two':'<div id="content">远处的灯</div>'};
    window.BookReaderNative={
      fetchPage(id,url){window.bookReaderNativeResult(id,{url,html:pages[new URL(url).pathname]});},
      setFullscreen(id,fullscreen){window.bookReaderNativeResult(id,{fullscreen});}
    };
    try{
      click('.nav-item[data-page="store"]');await ready('#store-results [data-action="source-open"]');
      click(innerWidth<=900?'#store-results [data-action="source-open"]':'.sources [data-action="source-open"]');
      await ready('#source-data');
      const transfer=new DataTransfer();
      transfer.items.add(new File([JSON.stringify([source,source,{...source,searchUrl:'@js:bad()'}])],'rules.json',{type:'application/json'}));
      const file=document.querySelector('#source-file');file.files=transfer.files;file.dispatchEvent(new Event('change'));
      await until(()=>document.querySelector('#source-data').value);
      click('[data-action="source-preview"]');await ready('#source-confirm');
      assert(document.querySelectorAll('.import-source').length===3&&document.querySelectorAll('.import-source input:checked').length===1);
      assert(document.querySelector('#dialog').scrollWidth<=document.querySelector('#dialog').clientWidth,'import overflow');
      click('[data-action="source-select"]');await until(()=>document.querySelector('#source-confirm').disabled);
      click('[data-action="source-select"]');await until(()=>!document.querySelector('#source-confirm').disabled);
      click('#source-confirm');await ready('.recent');
      assert((await storage.get('bookSources'))[0].legado.ruleContent.content==='id.content@html');
      click(innerWidth<=900?'.page-heading [data-action="store-manage"]':'.sources [data-action="store-manage"]');
      await ready('.managing .store-source');click('.sources [data-action="source-open"]');await ready('#source-data');
      document.querySelector('#source-data').value=site+'rules.json';
      click('[data-action="source-preview"]');await ready('#source-confirm');
      assert(document.querySelector('#source-confirm').disabled,'duplicate should require opt-in');
      click('[data-action="close-dialog"]');await until(()=>!document.querySelector('#dialog').open);
      click('.sources [data-action="store-edit"]');await ready('#source-rule');
      click('[data-action="source-save"]');await until(()=>!document.querySelector('#dialog').open);
      click('.page-heading [data-action="store-manage"]');await ready('.store-layout:not(.managing)');
      document.querySelector('#store-query').value='长河';click('[data-action="store-search"]');await ready('.store-book');
      assert(document.querySelector('.store-book').textContent.includes('远山'));
      const addButton=()=>document.querySelector('.store-book [data-action="store-import"]');
      const onShelf=()=>addButton()?.getAttribute('aria-pressed')==='true'&&!addButton().disabled&&addButton().textContent==='已在书架';
      const offShelf=()=>addButton()?.getAttribute('aria-pressed')==='false'&&!addButton().disabled&&addButton().textContent==='加入书架';
      const positions=()=>JSON.stringify([addButton(),document.querySelector('.store-book [data-action="store-read"]')].map(b=>{
        const {x,y,width,height}=b.getBoundingClientRect();return [x,y,width,height];
      }));
      assert(offShelf()&&addButton().querySelector('.ico.plus'));
      const before=positions();
      addButton().click();await until(onShelf);
      assert(addButton().querySelector('.ico.check')&&positions()===before,'shelf toggle moved actions');
      const saved=(await storage.all()).find(b=>b.sourceUrl===site+'book');
      assert(saved.title==='长河','word-count badge leaked into saved title');
      const previousButton=addButton();
      click('[data-action="store-search"]');await until(()=>addButton()!==previousButton&&onShelf());
      assert(!document.querySelector('.store-book [data-action="store-read"]').disabled);
      click('[data-action="store-read"]');await until(()=>document.querySelector('.reader-text')?.textContent.includes('故事开始'));
      assert(!window.badSource&&!document.querySelector('.reader-text').textContent.includes('badSource'));
      click('.reader-foot [data-action="next-chapter"]');await until(()=>document.querySelector('.reader-text')?.textContent.includes('远处的灯'));
      click('[data-action="exit-reader"]');await ready('.book-card');
      const book=(await storage.all()).find(b=>b.sourceUrl===site+'book');
      assert(book.id===saved.id&&book.title==='长河');
      assert((await storage.all()).filter(b=>b.sourceUrl===site+'book').length===1);
      assert(book.chapters.every(c=>c.text)&&book.onlineSelectors.content.legado.content==='id.content@html');
      const inLibrary='[data-action="book-menu"][data-id="'+book.id+'"]';
      click('.nav-item[data-page="store"]');await until(onShelf);
      const added=positions();
      addButton().click();await until(offShelf);
      assert(positions()===added&&addButton().querySelector('.ico.plus'),'remove shifted actions');
      assert(!document.querySelector('#dialog').open);
      click('.nav-item[data-page="library"]');await ready('.library');
      assert(!document.querySelector(inLibrary)&&!document.querySelector('.hero [data-id="'+book.id+'"]'),'removed book still on shelf');
      click('.nav-item[data-page="store"]');await until(offShelf);
      addButton().click();await until(onShelf);
      const restored=(await storage.all()).find(b=>b.id===book.id);
      assert(!restored.offShelf&&restored.position.chapter===book.position.chapter&&restored.chapters.every(c=>c.text),'restore lost progress or cache');
      click('.nav-item[data-page="library"]');await ready(inLibrary);
      click('[data-action="book-menu"][data-id="'+book.id+'"]');await ready('#dialog[open] [data-action="delete-book"]');
      click('[data-action="delete-book"]');await ready('[data-action="confirm-delete"]');click('[data-action="confirm-delete"]');
      await until(()=>!document.querySelector('.book-card [data-id="'+book.id+'"]'));
      click('.nav-item[data-page="store"]');await ready('.store-layout');
      assert(!addButton().disabled&&addButton().textContent==='加入书架','removed book must be addable again');
      click(innerWidth<=900?'.page-heading [data-action="store-manage"]':'.sources [data-action="store-manage"]');
      await ready('.managing [data-action="store-delete"]');click('[data-action="store-delete"]');
      await until(()=>!document.querySelector('.store-source'));
      click('.page-heading [data-action="store-manage"]');await ready('.store-layout:not(.managing)');
      click('.nav-item[data-page="library"]');await ready('.book-card');
    }finally{window.BookReaderNative=previous;}
  });
  await test('recommendations, subscriptions, validation and changing source preserve the current book',async()=>{
    const previous=window.BookReaderNative;
    const rules=['north','south'].map(name=>({
      bookSourceName:name,bookSourceUrl:'https://'+name+'.example/',searchUrl:'/q?name={{key}}',
      ruleSearch:{bookList:'.row!0',name:'a@text',bookUrl:'a@href'},
      ruleToc:{chapterList:'li[1:]@a',chapterName:'text',chapterUrl:'href'},
      ruleContent:{content:'class.main body@html'}
    }));
    const pages={'/rules':JSON.stringify(rules),'/q':'<div class="row">标题</div><div class="row"><a href="/story">换源样书</a></div>',
      '/story':'<ul><li>卷</li><li><a href="/c">第一章</a></li></ul>'};
    window.BookReaderNative={
      fetchPage(id,url){const u=new URL(url);window.bookReaderNativeResult(id,{url,html:pages[u.pathname]||
        '<div class="main body">'+u.hostname+' 风吹过小河，两岸的灯亮了起来。河面上的船在灯光下慢慢前行。</div>'});},
      setFullscreen(id,fullscreen){window.bookReaderNativeResult(id,{fullscreen});}
    };
    const close=async()=>{click('#dialog [data-action="close-dialog"]');await until(()=>!document.querySelector('#dialog').open);};
    const action=name=>click('[data-action="'+name+'"]');
    try{
      click('.nav-item[data-page="store"]');await ready('.store-layout');
      click(innerWidth<=900?'.page-heading [data-action="store-manage"]':'.sources [data-action="store-manage"]');
      await ready('.managing');click('.sources [data-action="source-picks"]');await ready('#source-preview');
      assert(document.querySelectorAll('#source-preview input:checked').length>=10,'recommended sources incompatible');
      await close();
      action('source-feeds');await ready('#source-feed');
      document.querySelector('#source-feed').value='https://north.example/rules';
      action('feed-add');await ready('[data-action="feed-pause"]');
      assert((await storage.get('bookSources')).length===2);
      action('feed-remove');await until(()=>!document.querySelector('[data-action="feed-pause"]'));await close();
      action('source-health');await ready('#source-query');
      document.querySelector('#source-query').value='换源样书';
      action('source-run');await until(()=>document.querySelectorAll('.probe-stages .pass').length===6);
      assert(document.querySelector('#dialog').scrollWidth<=document.querySelector('#dialog').clientWidth+1,'check overflow');
      await close();
      click('.page-heading [data-action="store-manage"]');await ready('.store-layout:not(.managing)');
      document.querySelector('#store-query').value='换源样书';action('store-search');
      await until(()=>document.querySelectorAll('[data-action="store-read"]').length===2);
      click('[data-action="store-read"][data-url="https://north.example/story"]');
      await until(()=>document.querySelector('.reader-text')?.textContent.includes('north.example'));
      const original=(await storage.all()).find(b=>b.title==='换源样书');
      const switcher=(innerWidth<=900?'.tool-strip':'.reader-tools')+' [data-action="switch-source"]';
      click(switcher);await ready('#switch-panel');action('switch-to');
      await until(()=>document.querySelector('.reader-text')?.textContent.includes('south.example'));
      const after=(await storage.all()).find(b=>b.title==='换源样书');
      assert(after.id===original.id&&after.sourceUrl===original.sourceUrl&&after.chapters[0].url===original.chapters[0].url);
      click(switcher);await ready('#dialog[open] #switch-panel');action('switch-to');
      await until(()=>document.querySelector('.reader-text')?.textContent.includes('north.example'));
      action('exit-reader');await ready('.book-card');
      click('[data-action="book-menu"][data-id="'+after.id+'"]');await ready('#dialog[open] [data-action="delete-book"]');
      action('delete-book');await ready('[data-action="confirm-delete"]');action('confirm-delete');
      await until(()=>!document.querySelector('.book-card [data-id="'+after.id+'"]'));
      click('.nav-item[data-page="store"]');await ready('.store-layout');
      click(innerWidth<=900?'.page-heading [data-action="store-manage"]':'.sources [data-action="store-manage"]');
      await ready('.managing');
      for(const left of [1,0]){action('store-delete');await until(()=>document.querySelectorAll('.store-source').length===left);}
      click('.page-heading [data-action="store-manage"]');await ready('.store-layout:not(.managing)');
      click('.nav-item[data-page="library"]');await ready('.book-card');
    }finally{window.BookReaderNative=previous;}
  });
  await test('source form discovery skips account and external forms and prefers GET',()=>{
    const source={id:'test',name:'test',url:'https://books.example/',selectors:{}};
    const parse=html=>parseSourcePage(html,source.url,source,'山').form;
    const query='<input type="search" name="q">';
    assert(!parse('<form method="post" action="https://other.example/">'+query+'</form>'));
    assert(!parse('<form method="post">'+query+'<input type="password"></form>'));
    assert(parse('<form method="post">'+query+'</form><form method="get">'+query+'</form>').method==='get');
  });
  await test('shelf tools and import navigation work in both layouts',async()=>{
    click('#sort');await ready('[data-sort="title"]');
    click('[data-sort="title"]');await until(()=>document.querySelector('#sort')?.textContent==='书名排序');
    click('#sort');await ready('[data-sort="recent"]');click('[data-sort="recent"]');
    await until(()=>!document.querySelector('#dialog').open);
    if(innerWidth<=900){click('[data-action="find-books"]');await ready('.searching');}
    const input=document.querySelector('#library-query');
    assert(input.offsetWidth>0,'search is hidden');
    input.value='山间来信';input.dispatchEvent(new Event('input',{bubbles:true}));
    assert(document.querySelectorAll('.compact .book-card').length===1);
    click('.nav-item[data-page="online"]');await ready('.import-layout');
    if(innerWidth<=900){
      assert(document.querySelector('.file-tile').offsetWidth>0);
      click('.option[data-view="link"]');
    }
    await until(()=>document.querySelector('#source-url')?.offsetWidth>0);
    assert(document.documentElement.scrollWidth<=innerWidth);
    click('.nav-item[data-page="library"]');await ready('.book-card');
  });
  await test('Sudugu chapter pagination retains a short terminal page without accepting a short first page',async()=>{
    const url='https://www.sudugu.cc/220/212994.html';
    const story='这是用于验证分页的原创测试正文。人物沿着长街走来，看见灯火映在水面，停下脚步细看。'.repeat(5);
    const page=(number,text,next)=>`<title>第137章 测试（${number} / 4）</title><h1>第137章 测试（${number} / 4）</h1><div class="con">${text}</div>${next?`<a href="${next}">下一页</a>`:''}`;
    const pages=[page(1,story,'212994_2.html'),page(2,story,'212994_3.html'),page(3,story,'212994_4.html'),page(4,'拜谢。<br>(本章完)')];
    let count=0;
    const chapter=await getChapter(async request=>({url:request,html:pages[count++]}),{title:'第137章 测试',url});
    assert(count===4);assert(chapter.text.endsWith('(本章完)'));
    let rejected=false;try{parseChapter(pages[3],url.replace('.html','_4.html'));}catch{rejected=true;}assert(rejected,'Short tail cannot be treated as a complete standalone chapter');
  });
  await test('source parser discovers a separate search entry before removing navigation',()=>{
    const source={id:'test',name:'test',url:'https://books.example/',selectors:{}};
    const parsed=parseSourcePage('<nav><a href="/search">搜索小说</a></nav><h1>小说网站</h1>',source.url,source,'凡人修仙传');
    assert(parsed.searchPageUrl==='https://books.example/search');assert(parsed.results.length===0);
  });
  await test('a direct book-detail redirect remains a search result despite its self link',()=>{
    const source={id:'sudu',name:'速读谷',url:'https://www.sudugu.cc/',selectors:{}};
    const html='<h1><em>万字</em><a href="/191/#dir">凡人修仙传</a></h1><p>作者：忘语</p><div id="dir"><a href="/191/1.html">第1章 山边小村</a><a href="/191/2.html">第2章 青牛镇</a></div>';
    const parsed=parseSourcePage(html,'https://www.sudugu.cc/191/',source,'凡人修仙传');
    assert(parsed.results.length===1);assert(parsed.results[0].url==='https://www.sudugu.cc/191/');assert(parsed.results[0].title==='凡人修仙传');
    const hit=parsed.results[0];
    assert(parseCatalog(html,hit.url).title===hit.title,'catalog must exclude the 万字 badge');
    assert(parseCatalog('<h1>万字长书</h1>',hit.url).title==='万字长书');
    assert(parseCatalog('<h1><em>万字</em><a>万字长书</a></h1>',hit.url).title==='万字长书');
    assert(parseCatalog('<meta name="og:novel:book_name" content="原书名"><h1>目录</h1>',hit.url).title==='原书名');
  });
  if(location.search.includes('reopen')){
    await test('books, notes and settings survive process restart',async()=>{const books=await storage.all();assert(books.length===3,'Expected 3 persisted books, got '+books.length);assert(books.some(b=>b.notes.some(n=>n.text==='界面测试笔记')));assert((await storage.get('settings')).fontSize===26);assert((await storage.get('draft')).completed.length===2);});
    await test('mobile bookshelf fits viewport',async()=>{assert(document.documentElement.scrollWidth<=window.innerWidth,'Horizontal overflow');});
    await test('mobile reader controls fit viewport',async()=>{
      click('[data-action="read"]');await ready('.reader-text');
      click('[data-action="fullscreen"]');await ready('.reader:not(.reading-immersive)');
      const footer=document.querySelector('.reader-foot');
      await until(()=>footer.getBoundingClientRect().bottom<=window.innerHeight+1);
      assert(document.documentElement.scrollWidth<=window.innerWidth);
      assert(footer.scrollWidth<=footer.clientWidth,'Chapter buttons overflow the footer');
      const viewport=document.querySelector('#reader-scroll');
      const height=viewport.clientHeight;
      const scrollStyle=getComputedStyle(viewport);
      assert(scrollStyle.paddingTop==='12px'&&scrollStyle.paddingBottom==='50px','Unexpected mobile scroll padding');
      click('.tool-strip [data-action="night"]');await ready('.reader[data-theme="dark"]');
      click('.tool-strip [data-action="night"]');await ready('.reader[data-theme="paper"]');
      click('.tool-strip [data-action="reader-settings"]');await ready('#font-size');
      click('#dialog [data-value="page"]');await ready('.reader[data-mode="page"]');
      click('#dialog [data-action="close-dialog"]');await until(()=>!document.querySelector('#dialog').open);
      click('[data-action="fullscreen"]');await ready('.reading-immersive');
      assert(height===viewport.clientHeight,'toolbar toggle resized the reading viewport');
      const pages=viewport.querySelector('.reader-pages').getBoundingClientRect();
      const head=document.querySelector('.reader-mini-head').getBoundingClientRect();
      const meter=document.querySelector('.reader-mini-foot .meter').getBoundingClientRect();
      assert(Math.abs(pages.top-head.bottom-8)<1,'Unexpected gap below the mobile header');
      assert(Math.abs(meter.top-pages.bottom-20)<1,'Unexpected gap above the mobile progress bar');
      const text=document.createRange();text.selectNodeContents(viewport.querySelector('.reader-text'));
      const lines=[...text.getClientRects()].filter(r=>r.width&&r.height);
      assert(lines.length&&lines.every(r=>r.top>=pages.top-1&&r.bottom<=pages.bottom+1),'Text outside the page');
      click('[data-action="exit-reader"]');await ready('.book-card');
    });
  }else{
    await test('first launch creates original sample bookshelf',async()=>assert(document.querySelectorAll('.book-card').length===1));
    await test('footer jumps to chapter starts and disables navigation at book boundaries',async()=>{
      click('[data-action="read"]');await ready('.reader-text');
      click('[data-action="fullscreen"]');await ready('.reader:not(.reading-immersive)');
      const previous='.reader-foot [data-action="prev-chapter"]',next='.reader-foot [data-action="next-chapter"]';
      assert(document.querySelector(previous)?.textContent==='上一章'&&document.querySelector(previous).disabled,'First chapter must disable 上一章');
      assert(document.querySelector(next)?.textContent==='下一章','Missing 下一章');
      click(next);await until(()=>document.querySelector('.chapter-heading')?.textContent.includes('第二章'));
      assert(document.querySelector(next).disabled&&document.querySelector('#chapter-progress').value==='0');
      click(previous);await until(()=>document.querySelector('.chapter-heading')?.textContent.includes('第一章'));
      assert(document.querySelector('#chapter-progress').value==='0','Previous chapter must open at its start');
      click('[data-action="exit-reader"]');await ready('.book-card');
    });
    await test('reading, bookmarks, notes and reading preferences',async()=>{
      click('[data-action="read"]');await ready('.reader-text');document.querySelector('#reader-scroll').scrollTop=160;await wait(400);click('[data-action="add-mark"]');await wait(200);click('[data-action="add-note"]');await ready('#note-text');document.querySelector('#note-text').value='界面测试笔记';document.querySelector('#note-quote').value='山间来信';click('[data-action="save-note"]');await until(()=>!document.querySelector('dialog[open]'));
      click('[data-action="reader-settings"]');await ready('#font-size');const input=document.querySelector('#font-size');input.value='26';input.dispatchEvent(new Event('input',{bubbles:true}));click('[data-action="close-dialog"]');assert(getComputedStyle(document.querySelector('.reader-text')).fontSize==='26px');
      click('[data-action="exit-reader"]');await ready('.book-card');click('[data-page="notes"]');await ready('.note-quote');assert(document.querySelector('main').textContent.includes('界面测试笔记'));click('[data-page="library"]');await ready('.book-card');click('[data-action="read"]');await ready('.reader-text');
    });
    await test('search navigates to matching text; contents change chapters',async()=>{
      click('[data-action="search-book"]');await ready('#book-search');document.querySelector('#book-search').value='河流';click('[data-action="run-search"]');await ready('[data-action="jump-result"]');click('[data-action="jump-result"]');await ready('.reader-text mark');assert(document.querySelector('mark').textContent==='河流');
      click('[data-action="toc"]');await ready('[data-action="jump-chapter"]');click('[data-action="jump-chapter"][data-chapter="1"]');await until(()=>document.querySelector('.chapter-heading')?.textContent.includes('第二章'));click('[data-action="exit-reader"]');await ready('.book-card');
    });
    await test('TXT file import and EPUB roundtrip',async()=>{
      const file=new File(['第一章 测试\n这是导入测试的正文。\n第二章 继续\n下一章内容。'],'import.txt',{type:'text/plain'}),dt=new DataTransfer();dt.items.add(file);const input=document.querySelector('#file-input');input.files=dt.files;input.dispatchEvent(new Event('change'));
      await until(()=>document.querySelectorAll('.book-card').length===2);const b=(await storage.all()).find(b=>b.title==='import');const restored=await readEpub(writeEpub(b));assert(restored.chapters.length===2);assert(restored.chapters[1].text.includes('下一章内容'));
    });
    await test('DOM parser orders catalog and strips scripts; paginated pages combine',async()=>{
      const catalog=parseCatalog(catalogHtml,'https://example.com/book/');assert(catalog.chapters.length===3);assert(catalog.chapters[0].title==='第一章 风起');const chapter=parseChapter(chapterHtml,'https://example.com/book/1.html');assert(chapter.nextUrl==='https://example.com/book/1_2.html');assert(!/广告|alert|请收藏/.test(chapter.text));assert(!window.chapterExecuted);
      const full=await getChapter(async url=>({url,html:url.endsWith('1_2.html')?'<div id="content">这是分页后的第二段正文，需要拼接在第一段之后。为了验证解析功能，这里再写一些测试文字。</div>':chapterHtml}),{url:'https://example.com/book/1.html',title:'第一章'});assert(full.text.includes('分页后的第二段'));
      const paged=await getCatalog(async url=>({url,html:url.includes('page2')?'<div id="list"><a href="/book/4.html">第四章 新篇</a></div>':catalogHtml.replace('</body>','<a href="/page2">下一页</a></body>')}),'https://example.com/catalog');assert(paged.chapters.length===4);
    });
    await test('chapter DOM fallback accepts unknown story containers and diagnoses challenge pages',async()=>{
      const text='山间的风带来雨后的气息，她推开窗，远处的灯在薄雾里亮着。没有人催促，路边的河流仍旧安静。';
      const html='<html><head><title>第45章 测试 - 小说</title></head><body><h1>网站名称</h1><h2>第45章 测试</h2><div class="novel-new-layout"><p>'+text+'</p><p>'+text+'</p><p>'+text+'</p></div><nav><a href="45_2">下一页</a></nav></body></html>';
      const chapter=parseChapter(html,'https://example.com/45');assert(chapter.text.includes('薄雾'));assert(chapter.title==='第45章 测试');assert(chapter.nextUrl==='https://example.com/45_2');
      try{parseChapter('<html><head><title>Just a moment...</title></head><body><form id="challenge-form">Verify</form></body></html>','https://example.com/45');throw new Error('Expected challenge');}catch(error){assert(error.code==='ERR_CHAPTER_VERIFICATION');assert(error.retryable===false);assert(error.diagnostic.html.includes('challenge-form'));}
    });
    await test('reading continues while background fetch adds chapters without replacing the article',async()=>{
      const body='这是离线抓取测试正文。河流穿过村庄，风从山间吹来，故事从这里开始。每个章节都应该被保存到本地书库，下一次打开仍然可以阅读。';
      window.mockFetches=[];window.BookReaderNative={
        setFullscreen(id,fullscreen){window.bookReaderNativeResult(id,{fullscreen});},
        fetchPage(id,url){
        window.mockFetches.push(url);
        const finish=()=>window.bookReaderNativeResult(id,{url,html:url.endsWith('/catalog')?catalogHtml:'<h1>测试章节</h1><div id="content">'+Array(12).fill(body).join('<br><br>')+'</div>'});
        if(url.endsWith('/2.html'))window.releasePendingChapter=finish;else setTimeout(finish,10);
      }};
      click('[data-page="online"]');await ready('#source-url');document.querySelector('#source-url').value='https://example.com/catalog';click('[data-action="parse-url"]');await ready('#range-end');document.querySelector('#range-end').value='2';click('[data-action="download"]');
      await ready('[data-action="read-downloading"]:not([disabled])');click('[data-action="read-downloading"]');await ready('.reader-text');await wait(100);
      const footerNext=document.querySelector('.reader-foot [data-action="next-chapter"]');
      assert(footerNext.disabled,'Next chapter is still downloading');
      const article=document.querySelector('.reader-text'),scroller=document.querySelector('#reader-scroll');scroller.scrollTop=150;await wait(100);const top=scroller.scrollTop;
      click('[data-action="add-mark"]');await until(()=>window.releasePendingChapter);window.releasePendingChapter();
      await until(()=>document.querySelector('#reader-download-task')?.title.includes('抓取已结束'));
      assert(!footerNext.disabled&&footerNext.textContent==='下一章','New chapter must enable the footer button');
      assert(document.querySelector('.reader-text')===article,'Reader article was replaced');assert(scroller.scrollTop===top,'Scroll position changed');assert(document.querySelector('#reader-chapter-number').textContent==='1 / 2 章');
      await until(()=>document.querySelector('#download-task')?.hidden===true);assert(document.querySelector('#reader-download-task'),'Task toolbar entry missing');assert(scroller.scrollTop===top,'Collapsing task notice moved the reader');
      const book=(await storage.all()).find(b=>b.title==='测试小说');assert(book.chapters.length===2);assert(book.bookmarks.length===1);assert(window.mockFetches.length===3);
      click('[data-action="exit-reader"]');await ready('.book-card');click('[data-page="online"]');await ready('[data-action="download"]');click('[data-action="download"]');await wait(100);assert(window.mockFetches.length===3);assert((await storage.get('draft')).completed.length===2);delete window.BookReaderNative;
      click('[data-page="library"]');await ready('.book-card');
    });
    await test('malicious backup is rejected without modifying bookshelf',async()=>{
      const before=(await storage.all()).length;const input=document.querySelector('#backup-input'),dt=new DataTransfer();dt.items.add(new File([JSON.stringify({version:1,books:[{id:'<script>'}]})],'bad.json',{type:'application/json'}));input.files=dt.files;input.dispatchEvent(new Event('change'));await wait(200);assert((await storage.all()).length===before);assert(document.querySelector('#toast').textContent.includes('备份书籍数据不完整'));
    });
    await test('Android LAN keeps an approved transfer alive when hidden, then releases it',async()=>{
      const {createIdentity,syncSession}=await import('../web/lan-protocol.mjs');
      const peer=await createIdentity(),policies=[];
      function queue(){
        const data=[],waiting=[];
        return {push(value){if(waiting.length)waiting.shift()(value);else data.push(value);},
          pop(){return data.length?Promise.resolve(data.shift()):new Promise(resolve=>waiting.push(resolve));}};
      }
      const incoming=queue(),outgoing=queue();
      let session,received=false;
      const visibility=hidden=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
        document.dispatchEvent(new Event('visibilitychange'));
      };
      window.BookReaderNative={
        syncNotifications:()=>true,
        syncPolicy(mask){policies.push(mask);if(mask===2)queueMicrotask(()=>visibility(true));},
        async lanRequest(id,op,value){
          if(op==='connect'){
            session=syncSession({self:peer,initiator:false,io:{read:outgoing.pop,send:incoming.push},
              authorize:()=>true,snapshot:()=>({version:1,books:[],bookSources:[]}),
              validate:data=>data,apply:data=>{received=data.books.length>0&&document.hidden;}});
          }
          if(op==='send')outgoing.push(value);
          window.bookReaderNativeResult(id,{value:op==='read'?await incoming.pop():op==='scan'?'192.168.1.8||':''});
        }
      };
      try{
        click('[data-page="settings"]');await ready('#lan-sync');
        click('[data-action="lan-toggle"]');await ready('#lan-ip');
        await until(()=>document.querySelector('#lan-address').textContent.includes('192.168.1.8'));
        document.querySelector('#lan-ip').value='192.168.1.9';
        click('[data-action="lan-connect"]:not([data-ip])');await ready('#lan-code');
        assert(!policies.includes(2),'must wait for approval');
        click('[data-action="lan-approve"]');
        await until(()=>document.querySelector('#lan-status').textContent.includes('同步完成'));
        await session;
        assert(received&&policies.at(-1)===0,'hidden LAN transfer or release failed');
        visibility(false);window.bookReaderSyncSignal('resume');
        click('[data-action="lan-toggle"]');await until(()=>!document.querySelector('#lan-ip'));
        click('[data-page="library"]');await ready('.book-card');
      }finally{delete document.hidden;delete window.BookReaderNative;}
    });
    await test('Android cloud settings, background upload, stop, automatic sync, snapshots and release prompt via mock bridge',async()=>{
      const files=new Map(),policies=[];
      const visibility=hidden=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
        document.dispatchEvent(new Event('visibilitychange'));
      };
      let hideDuringUpload=true,stopAtRequest=false;
      window.BookReaderNative={syncPolicy:mask=>policies.push(mask),syncNotifications:()=>false,github(id,op,json){
        const {repo,path,method,body}=JSON.parse(json);
        if(hideDuringUpload&&path?.startsWith('objects/')&&method==='PUT'){
          hideDuringUpload=false;visibility(true);
        }
        if(stopAtRequest){stopAtRequest=false;visibility(true);window.bookReaderSyncSignal('stop');}
        let response={status:200,data:{private:true,full_name:repo,default_branch:'main'}};
        if(op==='latest')response.data={tag_name:'v9.0.0',assets:[{name:'BookReader-9.0.0.apk',size:10240,digest:'sha256:'+'a'.repeat(64)}]};
        else if(path==='snapshots')response.data=[...files.keys()].filter(k=>k.startsWith('snapshots/')).map(k=>({type:'file',name:k.slice(10),sha:'abc'}));
        else if(path&&method==='PUT'){files.set(path,body.content);response.data={content:{sha:'abc'}};}
        else if(path)response=files.has(path)?{status:200,data:{sha:'abc',content:files.get(path),encoding:'base64'}}:{status:404};
        window.bookReaderNativeResult(id,response);
      }};
      try{
        click('[data-page="settings"]');await ready('#cloud-token');
        assert(document.querySelector('[data-action="background-switch"]').checked);
        assert(!document.querySelector('[data-action="background-notify"]').hidden);
        document.querySelector('#cloud-repo').value='example/private-reader';
        document.querySelector('#cloud-token').value='test-credential';
        document.querySelector('#cloud-pass').value='example-test-only';
        click('#cloud-includeBooks');click('[data-action="cloud-save"]');
        await until(()=>document.querySelector('#cloud-status').textContent.includes('已保存'));
        assert(!JSON.stringify(await storage.get('cloudConfig')).includes('test-credential'));
        click('[data-action="cloud-sync"]');
        await until(()=>document.querySelector('#cloud-status').textContent.includes('同步完成'));
        assert(files.has('index.json')&&[...files.keys()].some(p=>p.startsWith('objects/')));
        assert(document.hidden&&!hideDuringUpload&&policies.includes(1)&&policies.at(-1)===0,'background upload');
        visibility(false);window.bookReaderSyncSignal('resume');
        stopAtRequest=true;
        click('[data-action="cloud-sync"]');
        await until(()=>document.querySelector('#cloud-status').textContent.includes('中止'));
        assert(document.hidden&&policies.at(-1)===0,'notification stop');
        visibility(false);window.bookReaderSyncSignal('resume');
        click('#cloud-auto');click('[data-action="cloud-save"]');
        await until(()=>policies.at(-1)===4);
        const clock=Date.now;
        try{
          Date.now=()=>clock()+240000;
          visibility(true);window.bookReaderSyncSignal('tick');
          await until(()=>policies.includes(5)&&policies.at(-1)===4);
          assert(document.querySelector('#cloud-status').textContent.includes('同步完成'),'background auto merge');
        }finally{Date.now=clock;visibility(false);window.bookReaderSyncSignal('resume');}
        click('#cloud-auto');click('[data-action="cloud-save"]');
        await until(()=>policies.at(-1)===0);
        click('[data-action="cloud-list"]');await ready('[data-action="cloud-restore"]');
        click('[data-action="cloud-check"]');await ready('[data-action="cloud-install"]');
        click('[data-page="library"]');await ready('.book-card');
      }finally{delete document.hidden;delete window.BookReaderNative;}
    });
  }
  report.textContent=results.join('\n')+'\nALL PASSED';document.documentElement.dataset.tests='passed';
}catch(error){report.hidden=false;report.textContent=results.join('\n')+'\nFAILED: '+error.stack;document.documentElement.dataset.tests='failed';}
