import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readingParagraphs,parseTxt} from '../web/core.mjs';

test('TXT paragraphs with different indentation display with one consistent CSS indent',()=>{
  const text='程千帆长相清秀。\n\n　　穿上了黑色的巡捕制服。\n\n    书卷气息被遮掩。\n\t\t他没有立刻出门。\n\u00a0\u00a0而是坐下来。';
  assert.deepEqual(readingParagraphs(text),['程千帆长相清秀。','穿上了黑色的巡捕制服。','书卷气息被遮掩。','他没有立刻出门。','而是坐下来。']);
});
test('display normalization handles mixed line endings and retains internal text spacing',()=>{
  assert.deepEqual(readingParagraphs('  甲  乙 \r\n\t\r丙\n\n　\n丁\u2028戊\u2029己'),['甲  乙','丙','丁','戊','己']);
});
test('existing TXT content stays unchanged and normalized paragraphs still map to raw search offsets',()=>{
  const book=parseTxt('第5章 打探消息\n第一段。\n\n　　这是他的配枪，不是他昨天随身携带的那把枪。','小说.txt');
  const raw=book.chapters[0].text,paragraph=readingParagraphs(raw)[1];
  assert.ok(raw.includes('　　这是'));assert.equal(book.chapters[0].text,raw);
  const at=raw.indexOf('配枪'),start=raw.indexOf(paragraph);
  assert.equal(paragraph.slice(at-start,at-start+2),'配枪');
});
