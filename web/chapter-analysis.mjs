// Pure text scoring: browsers supply candidate DOM blocks, Node tests exercise
// the same decision rules without a browser or network access.
export const contentSelectors=[
  '#chaptercontent','#chapter-content','#chapter_content','#content',
  '#BookText','#booktxt','#readcontent','#read-content','#txtContent','#txt',
  '.read-content','.reading-content','.reader-content','.chapter-content',
  '.chapter_content','.chapter-body','.content-body','.read_chapterDetail',
  '.readcontext','.readContext','.novel-content','.book-content','.nr-content',
  '#nr1','#nr','.content_read .box_con #content','article'
];
export function textSignals(text){
  const paragraphs=text.split(/\n+/).map(s=>s.trim()).filter(Boolean);
  const length=text.replace(/\s/g,'').length;
  const punctuation=(text.match(/[。！？；，、：“”]|[.!?][\s\n]/g)||[]).length;
  const longParagraphs=paragraphs.filter(p=>p.length>=25).length;
  return {length,punctuation,paragraphs:paragraphs.length,longParagraphs};
}
export function isShortChapterTail(text,{continuation=false,terminal=false,trusted=false}={}){
  const value=text.trim(),length=value.replace(/\s/g,'').length;
  return continuation&&terminal&&trusted&&length>=4&&length<30&&/[（(](?:本章完|本章结束)[）)]\s*[。.!！]?$/.test(value);
}
export function contentScore(candidate,{pageLooksLikeChapter=false,custom=false}={}){
  const s=textSignals(candidate.text),linkRatio=(candidate.linkTextLength||0)/Math.max(1,candidate.rawLength||s.length);
  if((s.length<30&&!candidate.shortContinuation)||linkRatio>0.35)return -Infinity;
  if(!custom&&!candidate.known&&(!pageLooksLikeChapter||s.length<100||s.punctuation<3||s.longParagraphs<2))return -Infinity;
  if(!custom&&!candidate.shortContinuation&&s.punctuation===0&&s.longParagraphs<2)return -Infinity;
  let score=Math.min(s.length,24000)+s.punctuation*10+s.longParagraphs*35;
  score*=Math.max(0,1-linkRatio*3);
  if(candidate.known)score+=350;
  if(/(?:chapter|read|novel|book.?text|正文|nr1)/i.test(candidate.label||''))score+=200;
  score-=(candidate.headingCount||0)*120;
  if(/猜你喜欢|热门推荐|相关推荐|最新章节/.test(candidate.text))score-=Math.min(score*.6,1800);
  return score;
}
export function chooseContent(candidates,context){
  let best=null,bestScore=-Infinity;
  for(const candidate of candidates){const score=contentScore(candidate,context);if(score>bestScore){best=candidate;bestScore=score;}}
  // An ancestor with the same story plus navigation is less precise than its
  // descendant. Prefer a clean near-equivalent block rather than duplicating UI.
  if(best)for(const candidate of candidates){if(candidate===best)continue;const score=contentScore(candidate,context);if(score!==-Infinity&&candidate.text.length>=best.text.length*.8&&candidate.text.length<best.text.length&&best.text.includes(candidate.text)&&score>=bestScore*.8){best=candidate;bestScore=score;}}
  return best;
}
export function challengeType({title='',text='',hasChallenge=false,hasPassword=false}={}){
  if(hasChallenge||/^(?:just a moment|attention required|security verification|checking your browser|安全验证|人机验证|访问验证|请完成验证)/i.test(title.trim()))return 'verification';
  if((hasPassword&&text.length<1500)||/^(?:登录|登陆|用户登录|会员登录|sign in|log in)(?:\s|$|[-_|])/i.test(title.trim()))return 'login';
  if(/^(?:access denied|forbidden|访问被拒绝|访问受限|请求过于频繁)/i.test(title.trim()))return 'blocked';
  return null;
}
export class ChapterParseError extends Error{
  constructor(message,code,diagnostic){super(message);this.name='ChapterParseError';this.code=code;this.retryable=false;this.diagnostic=diagnostic;}
}
