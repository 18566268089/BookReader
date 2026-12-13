import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {parseTxt,decodeText,htmlText,bookProgress,chapterNumber,safeHttpUrl,makeBook} from '../web/core.mjs';
import {writeEpub,readEpub,zipStore,unzip} from '../web/epub.mjs';
import {isPublicAddress,fetchPage} from '../scripts/network.mjs';

test('TXT detects Chinese / English headings and retains preface and body',()=>{
  const b=parseTxt('\uFEFF前言\r\n\r\n第一章 初见\r\n正文一\r\n第二章 归途\r\n正文二\r\nChapter 3 Home\r\nend','旅行.txt');
  assert.equal(b.title,'旅行');assert.equal(b.chapters.length,4);assert.equal(b.chapters[1].title,'第一章 初见');assert.equal(b.chapters[2].text,'正文二');
  assert.equal(parseTxt('第 1 章 初见\n正文\n第 2 章 归途\n正文').chapters.length,2);
});
test('text decoding covers UTF-8, UTF-16 and GB18030',()=>{
  assert.equal(decodeText(new TextEncoder().encode('阅读')),'阅读');
  assert.equal(decodeText(Uint8Array.from([0xff,0xfe,0x2d,0x4e])),'中');
  assert.equal(decodeText(Uint8Array.from([0xd6,0xd0,0xce,0xc4])),'中文');
});
test('HTML text strips scripts and styles without executing imported content',()=>{
  assert.equal(htmlText('<p>甲&amp;乙</p><script>alert(1)</script><p>中文&#x3002;&#128512;</p>'),'甲&乙\n\n中文。😀');
});
test('book progress is weighted by chapter length',()=>{
  assert.equal(bookProgress({chapters:[{text:'a'.repeat(100)},{text:'b'.repeat(300)}],position:{chapter:1,ratio:0.5}}),63);
  assert.throws(()=>makeBook({chapters:[{text:''}]}),/正文/);
});
test('Chinese chapter sorting and URLs',()=>{
  assert.equal(chapterNumber('第一百零二章 再会'),102);assert.equal(chapterNumber('第两万三千一百章'),23100);assert.equal(chapterNumber('尾声'),null);
  assert.equal(safeHttpUrl('../2.html#end','https://example.com/book/1.html'),'https://example.com/2.html');
  for(const url of ['javascript:alert(1)','file:///etc/passwd','https://name:pass@example.com'])assert.throws(()=>safeHttpUrl(url));
});
test('EPUB roundtrip preserves metadata, order, Unicode and escaped text',async()=>{
  const book={title:'山间 <来信> & 风',author:'李 & 周',chapters:[{title:'第一章 <风>',text:'第一段 & 第二段\n\n看见 <script> 也只是文字。'},{title:'第二章 河',text:'中文 😀\n再见。'}]};
  const bytes=writeEpub(book),files=await unzip(bytes);assert.equal(new TextDecoder().decode(files.get('mimetype')),'application/epub+zip');
  assert.equal(new TextDecoder().decode(bytes.slice(30,38)),'mimetype');
  const restored=await readEpub(bytes);assert.equal(restored.title,book.title);assert.equal(restored.author,book.author);assert.equal(restored.chapters.length,2);assert.equal(restored.chapters[0].title,book.chapters[0].title);assert.equal(restored.chapters[0].text,book.chapters[0].text);assert.match(restored.chapters[1].text,/😀/);
  assert.deepEqual((await readEpub(writeEpub(restored))).chapters,restored.chapters);
});
test('ZIP checks integrity, truncation, encryption, unsupported compression',async()=>{
  const good=zipStore([['x','hello']]);assert.equal(new TextDecoder().decode((await unzip(good)).get('x')),'hello');
  const corrupt=good.slice();corrupt[31]^=1;await assert.rejects(()=>unzip(corrupt),/校验/);
  await assert.rejects(()=>unzip(good.slice(0,25)),/有效/);
  const encrypted=good.slice();new DataView(encrypted.buffer).setUint16(31+5+8,1,true);await assert.rejects(()=>unzip(encrypted),/加密/);
  const unsupported=good.slice();new DataView(unsupported.buffer).setUint16(31+5+10,12,true);await assert.rejects(()=>unzip(unsupported),/算法/);
});
test('ZIP imports real raw-deflate entries',async()=>{
  const plain=new TextEncoder().encode('中文正文 '.repeat(100));const compressed=deflateRawSync(plain);const stored=zipStore([['chapter',plain]]);
  const local=stored.slice(0,37),central=stored.slice(37+plain.length,-22),end=stored.slice(-22);
  const lv=new DataView(local.buffer);lv.setUint16(8,8,true);lv.setUint32(18,compressed.length,true);
  const cv=new DataView(central.buffer);cv.setUint16(10,8,true);cv.setUint32(20,compressed.length,true);
  new DataView(end.buffer).setUint32(16,local.length+compressed.length,true);
  const packed=new Uint8Array([...local,...compressed,...central,...end]);assert.deepEqual((await unzip(packed)).get('chapter'),plain);
});
test('EPUB reads nested package paths and encoded filenames',async()=>{
  const bytes=zipStore([['META-INF/container.xml','<container><rootfile full-path="OPS/book.opf"/></container>'],['OPS/book.opf','<package><metadata><dc:title>测试书</dc:title></metadata><manifest><item id="one" href="Text/%E4%B8%80.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/></spine></package>'],['OPS/Text/一.xhtml','<html><head><title>第一章</title></head><body><p>正文内容</p></body></html>']]);
  assert.equal((await readEpub(bytes)).chapters[0].text,'正文内容');
});
test('network denies private, reserved and non-HTTP destinations',async()=>{
  for(const address of ['127.0.0.1','10.0.0.1','172.16.0.1','192.168.1.1','169.254.1.2','100.64.0.1','0.0.0.0','::1','::ffff:127.0.0.1','fc00::1','fe80::1','2001:db8::1'])assert.equal(isPublicAddress(address),false,address);
  assert.equal(isPublicAddress('8.8.8.8'),true);assert.equal(isPublicAddress('2606:4700:4700::1111'),true);
  await assert.rejects(()=>fetchPage('http://127.0.0.1'),/内网/);await assert.rejects(()=>fetchPage('file:///x'),/HTTP/);await assert.rejects(()=>fetchPage('https://example.com:444/'),/端口/);
});
