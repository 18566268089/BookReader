import {escapeHtml, htmlText, entities, MAX_FILE} from './core.mjs';
const enc = new TextEncoder();
const dec = new TextDecoder();
const crcTable = Array.from({length:256}, (_,n) => {for(let k=0;k<8;k++) n=n&1 ? 0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(bytes) {let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function join(parts) {const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;}
export function zipStore(files) {
  const parts=[], central=[];let offset=0;
  for (const [name, value] of files) {
    const filename=enc.encode(name), data=typeof value==='string'?enc.encode(value):value, crc=crc32(data);
    const local=new Uint8Array(30+filename.length);const v=new DataView(local.buffer);
    v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,filename.length,true);local.set(filename,30);
    const dir=new Uint8Array(46+filename.length),d=new DataView(dir.buffer);d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(8,0x800,true);d.setUint32(16,crc,true);d.setUint32(20,data.length,true);d.setUint32(24,data.length,true);d.setUint16(28,filename.length,true);d.setUint32(42,offset,true);dir.set(filename,46);
    parts.push(local,data);central.push(dir);offset+=local.length+data.length;
  }
  const cd=join(central),end=new Uint8Array(22),v=new DataView(end.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,files.length,true);v.setUint16(10,files.length,true);v.setUint32(12,cd.length,true);v.setUint32(16,offset,true);
  return join([...parts,cd,end]);
}
export async function unzip(input) {
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
  if(bytes.length>MAX_FILE)throw new Error('文件超过 64 MB 限制');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let end=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(view.getUint32(i,true)===0x06054b50 && i+22+view.getUint16(i+20,true)===bytes.length){end=i;break;}
  if(end<0)throw new Error('不是有效的 EPUB / ZIP 文件');
  const count=view.getUint16(end+10,true);let cursor=view.getUint32(end+16,true), total=0;const files=new Map();
  if(count>12000 || count===65535)throw new Error('EPUB 条目过多或不支持 ZIP64');
  for(let i=0;i<count;i++) {
    if(cursor+46>bytes.length || view.getUint32(cursor,true)!==0x02014b50)throw new Error('EPUB 目录损坏');
    const flags=view.getUint16(cursor+8,true), method=view.getUint16(cursor+10,true), crc=view.getUint32(cursor+16,true), packed=view.getUint32(cursor+20,true), size=view.getUint32(cursor+24,true),nl=view.getUint16(cursor+28,true),extra=view.getUint16(cursor+30,true),comment=view.getUint16(cursor+32,true),offset=view.getUint32(cursor+42,true);
    if(flags&1)throw new Error('不支持加密 EPUB');
    total+=size;if(total>128*1024*1024 || size>16*1024*1024)throw new Error('EPUB 解压后过大');
    if(cursor+46+nl+extra+comment>bytes.length || offset+30>bytes.length || view.getUint32(offset,true)!==0x04034b50)throw new Error('EPUB 条目损坏');
    const name=dec.decode(bytes.subarray(cursor+46,cursor+46+nl));
    const start=offset+30+view.getUint16(offset+26,true)+view.getUint16(offset+28,true);
    if(start+packed>bytes.length)throw new Error('EPUB 数据不完整');
    let data=bytes.slice(start,start+packed);
    if(method===8) {
      if(typeof DecompressionStream==='undefined')throw new Error('浏览器或 Android System WebView 版本过旧，请更新后导入压缩 EPUB');
      const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();const chunks=[];let actual=0;
      while(true){const {done,value}=await reader.read();if(done)break;actual+=value.length;if(actual>size){await reader.cancel();throw new Error('EPUB 解压大小异常');}chunks.push(value);}
      data=join(chunks);
    } else if(method!==0)throw new Error('不支持该 EPUB 压缩算法');
    if(data.length!==size || crc32(data)!==crc)throw new Error('EPUB 校验失败，文件可能损坏');
    files.set(name,data);cursor+=46+nl+extra+comment;
  }
  return files;
}
function attr(tag,name){const m=tag.match(new RegExp('(?:^|\\s)'+name+'\\s*=\\s*(["\'])([\\s\\S]*?)\\1','i'));return m?entities(m[2]):'';}
function tags(xml,name){return [...xml.matchAll(new RegExp('<(?:[\\w.-]+:)?'+name+'\\b[^>]*>','gi'))].map(m=>m[0]);}
function element(xml,name){const m=xml.match(new RegExp('<(?:[\\w.-]+:)?'+name+'\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?'+name+'\\s*>','i'));return m?htmlText(m[1]):'';}
function resolvePath(base,href){const path=new URL(href,'https://epub.invalid/'+base).pathname.slice(1);return decodeURIComponent(path);}
export async function readEpub(input) {
  const files=await unzip(input); const get=path=>{const data=files.get(path);if(!data)throw new Error('EPUB 缺少文件：'+path);return dec.decode(data);};
  if(files.has('META-INF/encryption.xml'))throw new Error('暂不支持加密或带 DRM 的 EPUB');
  const container=get('META-INF/container.xml'); const root=tags(container,'rootfile').find(t=>attr(t,'full-path'));
  if(!root)throw new Error('找不到 EPUB 内容清单');
  const opfPath=attr(root,'full-path'),opf=get(opfPath), manifest=new Map(tags(opf,'item').map(t=>[attr(t,'id'),{href:attr(t,'href'),type:attr(t,'media-type'),properties:attr(t,'properties')}]));
  const chapters=[];
  for(const ref of tags(opf,'itemref')) {
    if(attr(ref,'linear')==='no')continue;
    const item=manifest.get(attr(ref,'idref'));if(!item || !item.type.includes('html') || item.properties.split(/\s/).includes('nav'))continue;
    const html=get(resolvePath(opfPath,item.href));
    const body=html.match(/<(?:[\w.-]+:)?body\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?body\s*>/i)?.[1]||html;
    const title=element(body,'h1')||element(body,'h2')||element(html,'title')||`第 ${chapters.length+1} 节`;
    // Store chapter headings separately so successive conversions do not duplicate them.
    const text=htmlText(body.replace(/^\s*<h[12]\b[^>]*>[\s\S]*?<\/h[12]\s*>/i,'')).trim();
    if(text)chapters.push({title,text});
  }
  if(!chapters.length)throw new Error('EPUB 没有可读取的文字章节');
  return {title:element(opf,'title')||'未命名 EPUB',author:element(opf,'creator')||'未知作者',chapters};
}
export function writeEpub(book) {
  const x=escapeHtml, id='urn:uuid:'+(book.id||globalThis.crypto.randomUUID());
  const files=[['mimetype','application/epub+zip'],['META-INF/container.xml','<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>']];
  const manifest=[],spine=[],nav=[];
  book.chapters.forEach((c,i)=>{
    const name=`chapter-${i+1}.xhtml`;manifest.push(`<item id="c${i}" href="${name}" media-type="application/xhtml+xml"/>`);spine.push(`<itemref idref="c${i}"/>`);nav.push(`<li><a href="${name}">${x(c.title)}</a></li>`);
    files.push(['OEBPS/'+name,`<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN"><head><title>${x(c.title)}</title></head><body><h1>${x(c.title)}</h1>${c.text.split(/\n+/).filter(Boolean).map(p=>`<p>${x(p)}</p>`).join('')}</body></html>`]);
  });
  files.push(['OEBPS/nav.xhtml',`<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><h1>${x(book.title)}</h1><ol>${nav.join('')}</ol></nav></body></html>`]);
  files.push(['OEBPS/content.opf',`<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="zh-CN"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">${x(id)}</dc:identifier><dc:title>${x(book.title)}</dc:title><dc:creator>${x(book.author||'未知作者')}</dc:creator><dc:language>zh-CN</dc:language><meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/,'Z')}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>`]);
  return zipStore(files);
}
