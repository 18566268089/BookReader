import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chooseContent,contentScore,challengeType,ChapterParseError,isShortChapterTail} from '../web/chapter-analysis.mjs';
const story='山间的风带来雨后的气息，她推开窗，远处的灯在薄雾里亮着。没有人催促，路边的河流仍旧安静。\n\n桌上那封信已经等了很多天，她终于坐下来，把那些没有说完的话慢慢写下。纸上的字迹清晰而温柔。\n\n天色渐渐暗下来了，她把信放进抽屉，准备明天沿着河岸去看看。总有一些新的风景，值得认真等待。';

test('automatic extraction finds story blocks and rejects lengthy catalogs',()=>{
  const narrative={text:story,rawLength:story.length,linkTextLength:0,label:'unfamiliar-layout'};
  const catalogText='第一章 回家 第二章 出发 第三章 等待 第四章 再会 '.repeat(50);
  const catalog={text:catalogText,rawLength:catalogText.length,linkTextLength:catalogText.length*.9,label:'catalog'};
  assert.equal(chooseContent([catalog,narrative],{pageLooksLikeChapter:true}),narrative);
  assert.equal(chooseContent([catalog],{pageLooksLikeChapter:true}),null);
  assert.equal(chooseContent([narrative],{pageLooksLikeChapter:false}),null);
});

test('a trusted continuation can retain the verified tiny final page',()=>{
  for(const text of ['拜谢。\n\n(本章完)','（本章完）']){
    const shortContinuation=isShortChapterTail(text,{continuation:true,terminal:true,trusted:true});
    assert.equal(shortContinuation,true);
    assert.notEqual(contentScore({text,known:true,shortContinuation,rawLength:text.length},{pageLooksLikeChapter:true}),-Infinity);
  }
});
test('first pages, nonterminal pages and unknown containers retain minimum content checks',()=>{
  const good={continuation:true,terminal:true,trusted:true};
  for(const flag of ['continuation','terminal','trusted'])assert.equal(isShortChapterTail('拜谢。（本章完）',{...good,[flag]:false}),false);
  for(const text of ['', '正在加载，请稍候。','上一章 下一章 目录','正文稍后更新'])assert.equal(isShortChapterTail(text,good),false);
  assert.equal(contentScore({text:'拜谢。（本章完）',known:true},{pageLooksLikeChapter:true}),-Infinity);
});

test('nested near-equivalent blocks prefer the story without extra UI',()=>{
  const body={text:story,rawLength:story.length,linkTextLength:0,label:'chapter'};
  const outer={text:'网站名称\n'+story+'\n字体设置 返回目录',rawLength:story.length+50,linkTextLength:5,label:'wrapper',headingCount:1};
  assert.equal(chooseContent([outer,body],{pageLooksLikeChapter:true}),body);
});

test('empty, placeholder and navigation-only candidates do not become novel text',()=>{
  for(const text of ['加载中…','正文正在加载，请稍后再试。','上一章 下一章 返回目录 加入书签'.repeat(10)]){
    assert.equal(contentScore({text,known:false}, {pageLooksLikeChapter:true}),-Infinity);
  }
  assert.notEqual(contentScore({text:story,known:true},{pageLooksLikeChapter:false}),-Infinity);
});

test('verification and login pages are explicit while story keywords are not challenges',()=>{
  assert.equal(challengeType({title:'Just a moment...'}),'verification');
  assert.equal(challengeType({title:'用户登录 - 笔趣阁',hasPassword:true,text:'登录后继续'}),'login');
  assert.equal(challengeType({title:'Access denied'}),'blocked');
  assert.equal(challengeType({title:'第45章 安全验证',text:story+'他看到了登录验证页面。'}),null);
  const error=new ChapterParseError('未识别到正文','ERR_CHAPTER_CONTENT',{url:'https://example.com/1'});
  assert.equal(error.retryable,false);assert.equal(error.diagnostic.url,'https://example.com/1');
});
