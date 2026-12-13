export const MAX_FILE = 64 * 1024 * 1024;
export const uid = () => globalThis.crypto.randomUUID();
export const escapeHtml = (s = '') => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function entities(s) {
  return s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, c) => {
    if (c[0] === '#') { const n = c[1].toLowerCase() === 'x' ? parseInt(c.slice(2), 16) : Number(c.slice(1)); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
    return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '})[c.toLowerCase()];
  });
}
export function htmlText(html) {
  return entities(String(html).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|iframe|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?\s*>|<\/(?:p|div|h[1-6]|li|section|article|blockquote|tr)\s*>/gi, '\n').replace(/<[^>]*>/g, ''))
    .replace(/\r/g, '').split('\n').map(s => s.replace(/[\t \u00a0\u3000]+/g, ' ').trim()).filter(Boolean).join('\n\n');
}
export function decodeText(bytes, encoding) {
  if (encoding) { try { return new TextDecoder(encoding).decode(bytes); } catch {} }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', {fatal:true}).decode(bytes); } catch { return new TextDecoder('gb18030').decode(bytes); }
}
export function parseTxt(text, title = '未命名书籍') {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n'); const chapters = []; let current = {title:'正文', text:''}; let body = [];
  const heading = /^\s*(?:第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回卷部篇集].{0,55}|(?:chapter|book)\s+[\divxlc]+\b.{0,55}|序章|楔子|尾声|后记|引子)\s*$/i;
  for (const line of lines) {
    if (heading.test(line) && line.trim().length < 70) {
      if (body.join('').trim()) chapters.push({...current, text:body.join('\n').trim()});
      current = {title:line.trim(), text:''}; body = [];
    } else body.push(line);
  }
  if (body.join('').trim() || !chapters.length) chapters.push({...current, text:body.join('\n').trim()});
  return {title:title.replace(/\.(txt|epub)$/i, ''), author:'未知作者', chapters};
}
export function bookText(book) { return [book.title, book.author, ...book.chapters.flatMap(c => [c.title, c.text])].join('\n\n'); }
// Paragraph indentation belongs to the reader's CSS, not the TXT's padding.
// Normalize only for display so stored text, exports and search offsets stay intact.
export function readingParagraphs(text){
  return String(text??'').split(/[\r\n\u2028\u2029]+/).map(line=>line.trim()).filter(Boolean);
}
export function bookProgress(book) {
  if(book.online)return Math.round(100*((book.position?.chapter||0)+(book.position?.ratio||0))/Math.max(1,book.chapters.length));
  const total = book.chapters.reduce((n,c) => n + c.text.length, 0);
  if (!total) return 0;
  const index = Math.min(book.position?.chapter || 0, book.chapters.length - 1);
  const before = book.chapters.slice(0,index).reduce((n,c) => n+c.text.length,0);
  return Math.round(100 * (before + (book.position?.ratio || 0) * book.chapters[index].text.length) / total);
}
export function makeBook(data) {
  if (!data.chapters?.length || !data.chapters.some(c => c.text?.trim())) throw new Error('没有找到可阅读的正文');
  return {...data, id:uid(), createdAt:Date.now(), updatedAt:Date.now(), position:{chapter:0,ratio:0}, bookmarks:[], notes:[], favorite:false};
}
export function safeHttpUrl(raw, base) {
  const url = new URL(raw, base);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw new Error('请输入有效的 HTTP 或 HTTPS 网址');
  url.hash = ''; return url.href;
}
export function chapterNumber(s) {
  const m = s.match(/第\s*([\d零〇一二三四五六七八九十百千万两]+)\s*[章回节]/);
  if (!m) return null;
  if (/^\d+$/.test(m[1])) return Number(m[1]);
  const digits = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
  let total=0, section=0, n=0;
  for (const c of m[1]) { if (c in digits) n=digits[c]; else {const u={'十':10,'百':100,'千':1000,'万':10000}[c]; if(u===10000){total+=(section+n)*u;section=0;}else section+=(n||1)*u;n=0;} }
  return total+section+n;
}
