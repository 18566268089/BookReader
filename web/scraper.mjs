import {safeHttpUrl, chapterNumber} from './core.mjs';
import {contentSelectors,chooseContent,challengeType,ChapterParseError,isShortChapterTail} from './chapter-analysis.mjs';
export const PRESET_URL = 'https://www.bqquge.org/168/1890160';
const defaultContent=contentSelectors.join(', ');
const cleanPattern = /^(?:请收藏|请记住|最新网址|手机用户|本章未完|加入书签|投推荐票|返回目录|上一章|下一章|笔趣阁.*https?:)/;
function parse(html) {const doc=new DOMParser().parseFromString(html,'text/html');doc.querySelectorAll('script,style,iframe,noscript,.ads,.ad,.adsbygoogle').forEach(n=>n.remove());return doc;}
function textOf(el) {
  const clone=el.cloneNode(true);clone.querySelectorAll('script,style,iframe,noscript,form,nav,button,header,footer,.readinline,.bottem,.bottom,.top,.ads,.ad,.adsbygoogle,[hidden],[aria-hidden="true"]').forEach(n=>n.remove());clone.querySelectorAll('a').forEach(n=>n.remove());clone.querySelectorAll('br').forEach(n=>n.replaceWith('\n'));clone.querySelectorAll('p,div,section').forEach(n=>n.append('\n'));
  return clone.textContent.split(/\r?\n/).map(s=>s.replace(/[\s\u00a0\u3000]+/g,' ').trim()).filter(s=>s && !cleanPattern.test(s)).join('\n\n');
}
export function parseCatalog(html, url, selector='') {
  const doc=parse(html),base=safeHttpUrl(url),origin=new URL(base).origin;
  const heading=doc.querySelector('h1')?.cloneNode(true);
  // Some directories put a word-count badge beside the title inside h1.
  for(const badge of heading?.querySelectorAll('em,span,small,i')||[]){
    if(/^(?:\d+(?:\.\d+)?\s*)?万字$/.test(badge.textContent.trim())&&heading.textContent.trim()!==badge.textContent.trim())badge.remove();
  }
  const title=doc.querySelector('meta[property="og:novel:book_name"],meta[name="og:novel:book_name"]')?.content.trim() || heading?.textContent.trim() || doc.title.split(/[_|\-]/)[0].trim();
  const author=(doc.querySelector('meta[property="og:novel:author"]')?.content || doc.body?.textContent.match(/作\s*者\s*[:：]\s*([^\n\r]{1,35})/)?.[1] || '未知作者').trim();
  const scope=selector?doc.querySelector(selector):(doc.querySelector('#list, .listmain, .book_list, .chapterlist, #chapterlist, .list-chapter, .volume')||doc.body);
  if(!scope)throw new Error('没有匹配到目录容器，请检查目录选择器');
  const chapters=[];
  for(const a of scope.querySelectorAll('a[href]')) {
    const name=a.textContent.trim();let href;try{href=safeHttpUrl(a.getAttribute('href'),base);}catch{continue;}
    if(new URL(href).origin!==origin || href===base || !name || /^(?:上一页|下一页|首页|末页|最新章节|返回|正文|目录|点击阅读|开始阅读)$/.test(name))continue;
    if(!selector && !/第.{1,20}[章回节卷]|序章|楔子|尾声|后记|番外|完本感言|上架感言|chapter\s+\d/i.test(name))continue;
    chapters.push({title:name,url:href});
  }
  // Keep the full catalog order and remove an initial "latest chapters" block when a full catalog repeats it.
  const unique=new Map();for(const c of chapters){unique.delete(c.url);unique.set(c.url,c);}
  const ordered=[...unique.values()];
  if(ordered.length>1 && ordered.every(c=>chapterNumber(c.title)!==null))ordered.sort((a,b)=>chapterNumber(a.title)-chapterNumber(b.title));
  const next=[...doc.querySelectorAll('a[href]')].find(a=>/^(?:下一页|下页|下一頁)[>›»\s]*$/.test(a.textContent.trim()));
  let nextUrl=null;if(next){try{nextUrl=safeHttpUrl(next.getAttribute('href'),base);if(new URL(nextUrl).origin!==origin || nextUrl===base)nextUrl=null;}catch{}}
  const isChapterPage=!!doc.querySelector(defaultContent)&&/第.{1,20}[章回节]|chapter\s+\d/i.test(doc.querySelector('h1')?.textContent||doc.title);
  const directory=[...doc.querySelectorAll('a[href]')].find(a=>/^(?:返回目录|章节目录|全部章节|目录|查看目录|回目录|目\s*录)$/.test(a.textContent.trim()));
  let catalogUrl=null;if(directory){try{catalogUrl=safeHttpUrl(directory.getAttribute('href'),base);if(new URL(catalogUrl).origin!==origin||catalogUrl===base)catalogUrl=null;}catch{}}
  if(!ordered.length&&isChapterPage&&!catalogUrl)ordered.push({title:doc.querySelector('h1')?.textContent.trim()||title,url:base});
  return {title:title||'网络书籍',author,chapters:ordered,nextUrl,catalogUrl,isChapterPage};
}
export function parseChapter(html,url,selector='',{continuation=false}={}) {
  const doc=parse(html);
  const chapterTitlePattern=/第\s*.{1,20}[章回节]|chapter\s+\d/i;
  const heading=([...doc.querySelectorAll('h1,h2')].find(n=>chapterTitlePattern.test(n.textContent))?.textContent||doc.querySelector('h1')?.textContent||'').replace(/\s+/g,' ').trim();
  const pageLooksLikeChapter=chapterTitlePattern.test(heading+' '+doc.title);
  const trustedSudugu=/^(?:www\.)?sudugu\.cc$/i.test(new URL(url).hostname);
  const pageMarker=(doc.title+' '+heading).match(/[（(]\s*(\d+)\s*\/\s*(\d+)\s*[）)]/);
  const terminal=!!pageMarker&&Number(pageMarker[1])>1&&pageMarker[1]===pageMarker[2]&&![...doc.querySelectorAll('a[href]')].some(a=>/^(?:下一页|下页)\s*$/.test(a.textContent.trim()));
  const containers=[...doc.querySelectorAll('[id],[class]')].slice(0,80).map(n=>n.tagName.toLowerCase()+(n.id?'#'+n.id:'')+[...n.classList].slice(0,3).map(c=>'.'+c).join(''));
  const diagnostic={url,title:doc.title||heading,htmlLength:html.length,preview:(doc.body?.textContent||'').replace(/\s+/g,' ').slice(0,600),containers,html};
  const challenge=challengeType({title:doc.title,text:doc.body?.textContent||'',hasChallenge:(doc.body?.textContent.length||0)<1500&&!!doc.querySelector('#cf-challenge-running, #challenge-form, .cf-turnstile, [data-sitekey]'),hasPassword:!!doc.querySelector('input[type="password"]')});
  if(challenge)throw new ChapterParseError(challenge==='login'?'网站返回了登录页，当前不能提取正文':challenge==='verification'?'网站返回了验证页，需要在浏览器完成验证后才能访问':'网站返回了访问限制页，请稍后再试','ERR_CHAPTER_'+challenge.toUpperCase(),diagnostic);
  const candidates=[],seen=new Set();
  function add(el,known=false){
    if(seen.has(el)||el.matches('nav,header,footer,form'))return;seen.add(el);
    const raw=el.textContent||'';
    const text=textOf(el);
    const shortContinuation=pageLooksLikeChapter&&isShortChapterTail(text,{continuation,terminal,trusted:trustedSudugu&&el.matches('.con')});
    if(raw.trim().length<30&&!shortContinuation)return;
    candidates.push({el,known,text,shortContinuation,rawLength:raw.length,linkTextLength:[...el.querySelectorAll('a')].reduce((n,a)=>n+(a.textContent?.length||0),0),headingCount:el.querySelectorAll('h1,h2,h3').length,label:el.id+' '+el.className});
  }
  if(selector){
    let selected;try{selected=[...doc.querySelectorAll(selector)];}catch{throw new ChapterParseError('正文 CSS 选择器格式无效，请检查后重试','ERR_CHAPTER_SELECTOR',diagnostic);}
    selected.forEach(el=>add(el,true));
  }else{
    if(trustedSudugu)doc.querySelectorAll('.con').forEach(el=>add(el,true));
    doc.querySelectorAll(defaultContent).forEach(el=>add(el,true));
    // Unknown site layouts: select text-dense story blocks, never accept a
    // collection of chapter links just because its text is long.
    if(pageLooksLikeChapter)Array.from(doc.querySelectorAll('main,article,section,div')).slice(0,1800).forEach(el=>add(el));
  }
  const selected=chooseContent(candidates,{pageLooksLikeChapter,custom:!!selector});
  if(!selected)throw new ChapterParseError(selector?'正文选择器没有匹配到有效正文，请查看失败页面诊断':'未识别到正文区域，请查看失败页面诊断；页面可能为新布局或需动态加载','ERR_CHAPTER_CONTENT',diagnostic);
  const next=[...doc.querySelectorAll('a[href]')].find(a=>/^(?:下一页|下页|下一頁)[>›»\s]*$/.test(a.textContent.trim()));
  let nextUrl=null;if(next){try{nextUrl=safeHttpUrl(next.getAttribute('href'),url);if(new URL(nextUrl).origin!==new URL(url).origin || nextUrl===url)nextUrl=null;}catch{}}
  let text=selected.text;
  if(heading&&text.startsWith(heading))text=text.slice(heading.length).trim();
  if(text.length<30&&!selected.shortContinuation)throw new ChapterParseError('识别到的正文过短，请查看失败页面诊断','ERR_CHAPTER_CONTENT',diagnostic);
  return {text,title:heading,nextUrl};
}
export async function getCatalog(fetchPage,url,selector='',onProgress=()=>{}) {
  let current=safeHttpUrl(url),book=null;const pages=new Set(),seen=new Set();
  while(current && pages.size<30) {
    if(pages.has(current))throw new Error('目录分页形成循环，请检查网站结构');
    pages.add(current);onProgress(`正在解析第 ${pages.size} 页目录…`);
    const result=await fetchPage(current);const parsed=parseCatalog(result.html,result.url||current,selector);
    if(pages.size===1&&parsed.catalogUrl&&(parsed.isChapterPage||!parsed.chapters.length)){current=parsed.catalogUrl;continue;}
    if(!book)book={title:parsed.title,author:parsed.author,sourceUrl:url,chapters:[]};
    for(const c of parsed.chapters)if(!seen.has(c.url)){seen.add(c.url);book.chapters.push(c);}
    current=parsed.nextUrl;
  }
  if(current)throw new Error('目录超过 30 页，请缩小导入范围');
  if(!book?.chapters.length)throw new Error('未找到章节链接。可填写目录 CSS 选择器，或确认输入的是小说目录页');
  return book;
}
export async function getChapter(fetchPage,chapter,selector='',shouldStop=()=>false) {
  const pages=new Set(),chunks=[];let url=chapter.url;
  while(url && pages.size<20) {
    if(shouldStop())throw new Error('已暂停');
    if(pages.has(url))throw new Error('正文分页形成循环');pages.add(url);
    const result=await fetchPage(url);const parsed=parseChapter(result.html,result.url||url,selector,{continuation:chunks.length>0});chunks.push(parsed.text);url=parsed.nextUrl;
  }
  if(url)throw new Error('单章超过 20 页，请检查正文分页规则');
  return {...chapter,text:chunks.join('\n\n')};
}
