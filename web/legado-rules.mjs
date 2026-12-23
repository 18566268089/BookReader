import {pickNodes,selectorSyntax} from './legado-syntax.mjs';
import {htmlText} from './core.mjs';
import {challengeType} from './chapter-analysis.mjs';

// An imported source is data. Never evaluate expressions as JavaScript.
export function pageRoot(html){
  if(/^\s*[\[{]/.test(html)){
    try{return JSON.parse(html);}catch{throw Error('书源返回的 JSON 格式无效');}
  }
  const doc=new DOMParser().parseFromString(html,'text/html');
  doc.querySelectorAll('script,style,noscript,iframe,object,embed').forEach(n=>n.remove());
  if(challengeType({title:doc.title,text:doc.body?.textContent||''}))throw Error('书源需要登录或验证');
  return doc;
}

const isNode=value=>typeof Node!=='undefined'&&value instanceof Node;
function pathParts(path){
  let rest=path.replaceAll('.[','[').replace(/^@json:/i,'').trim().replace(/^\$/,'');
  const parts=[];
  while(rest){
    const m=rest.match(/^(?:\.?([\w\u0080-\uffff-]+)|\[(\*|-?\d+)\]|\[['"]([^'"]+)['"]\])/);
    if(!m||parts.length>=32)throw Error('暂不支持此 JSONPath 表达式');
    parts.push(m[1]??m[2]??m[3]);rest=rest.slice(m[0].length);
  }
  return parts;
}
function jsonValues(root,rule){
  let values=[root];
  for(const key of pathParts(rule)){
    values=values.flatMap(v=>{
      if(v==null||typeof v!=='object')return [];
      if(key==='*')return Object.values(v);
      if(Array.isArray(v)&&/^-\d+$/.test(key))return [v.at(Number(key))];
      return Object.hasOwn(v,key)?[v[key]]:[];
    }).filter(v=>v!=null);
    if(values.length>20000)throw Error('书源返回的节点过多');
  }
  return values.flat();
}
function xpathValues(root,rule){
  let path=rule.replace(/^@xpath:/i,'').trim();
  if(root.nodeType!==9&&path.startsWith('//'))path='.'+path;
  const doc=root.ownerDocument||root;
  const result=doc.evaluate(path,root,null,XPathResult.ANY_TYPE,null);
  switch(result.resultType){
    case 1:return [result.numberValue];
    case 2:return [result.stringValue];
    case 3:return [result.booleanValue];
    default:{
      const out=[];
      for(let node=result.iterateNext();node;node=result.iterateNext()){
        if(out.length>=20000)throw Error('XPath 返回的节点过多');
        out.push(node);
      }
      return out;
    }
  }
}

function select(root,part,css){
  if(!part||part==='self')return [root];
  const slice=!css&&part.match(/(?:\[(!?[-\d:,]+)\]|(!\d+(?:,-?\d+)*))$/);
  if(slice)part=part.slice(0,-slice[0].length);
  const index=part.match(/:eq\((-?\d+)\)$/i)||(!css&&part.match(/(?:\.(-?\d+)|\[(-?\d+)\])$/));
  if(index)part=part.slice(0,-index[0].length);
  const contains=part.match(/:contains(?:Own)?\(([^()]*)\)$/i);
  if(contains)part=part.slice(0,-contains[0].length)||'*';
  const native=!css&&part.match(/^(class|id|tag|text)\.(.+)$/i);
  let items;
  if(part==='children'&&!css)items=[...root.children];
  else if(native?.[1]==='text'){
    items=Array.from(root.querySelectorAll('*')).filter(n=>n.textContent.trim()===native[2]&&!n.children.length);
  }else{
    const selector=native?({class:'.',id:'#',tag:''})[native[1].toLowerCase()]+native[2].split(/\s+/).map(s=>CSS.escape(s)).join('.'):part;
    items=Array.from(root.querySelectorAll(selector.replace(/\[([\w-]+[*^$|~]?=)([^\s"'[\]]+)\]/g,'[$1"$2"]')));
  }
  if(contains){
    const term=contains[1].replace(/^["']|["']$/g,'');
    const own=/^:containsOwn/i.test(contains[0]);
    items=items.filter(n=>(own?extract([n],'ownText',false).join(' '):n.textContent).includes(term));
  }
  if(slice)items=pickNodes(items,slice[1]||slice[2]);
  return index?[items.at(Number(index[1]??index[2]))].filter(Boolean):items;
}
function extract(nodes,attr,body){
  return nodes.map(n=>{
    if(!isNode(n))return String(n);
    if(!n.getAttribute)return n.textContent||'';
    if(attr==='ownText'||attr==='textNodes')return [...n.childNodes].filter(v=>v.nodeType===3).map(v=>v.textContent.trim()).filter(Boolean).join(attr==='ownText'?' ':'\n');
    if(attr==='html'||attr==='all'||body&&attr==='text')return htmlText(n.innerHTML);
    if(attr==='text')return n.textContent;
    return n.getAttribute(attr)||'';
  }).map(v=>v.trim()).filter(Boolean);
}
function readOne(root,expr,list,body){
  expr=expr.trim();
  if(!expr)throw Error('提取表达式不能为空');
  if(!isNode(root))return jsonValues(root,expr);
  if(/^(?:@xpath:|\.?\/\/)/i.test(expr)){
    const values=xpathValues(root,expr);
    return list?values:extract(values,'text',body);
  }
  if(/^@json:|^\$/.test(expr))throw Error('期望 JSON，实际返回网页');
  const css=/^@css:/i.test(expr);
  const parts=expr.replace(/^@css:/i,'').split('@').map(p=>p.trim()).filter(Boolean);
  let attr='text';
  if(!list&&(parts.length>1||/^(?:text|textNodes|ownText|html|all|href|src|content|title|value|data-[\w-]+)$/.test(parts[0])))attr=parts.pop();
  let nodes=[root];
  for(const part of parts){
    nodes=nodes.flatMap(n=>select(n,part,css));
    if(nodes.length>20000)throw Error('书源返回的节点过多');
  }
  return list?nodes:extract(nodes,attr,body);
}
function evaluate(root,expr,list,body){
  for(const choice of expr.split('||')){
    const groups=choice.split('%%').map(group=>group.split('&&').flatMap(part=>readOne(root,part,list,body)));
    const values=groups.length===1?groups[0]:[];
    if(groups.length>1)for(let i=0;i<Math.max(...groups.map(g=>g.length));i++)
      for(const group of groups)if(i<group.length)values.push(group[i]);
    if(values.length)return values;
  }
  return [];
}

// Patterns are untrusted. Regular substitutions forbid grouping and backreferences.
// Capture extraction below validates its single group separately.
function cleanupPattern(pattern){
  // Support two lazy spans in short chapter labels; cap the candidate length for those rules.
  const atoms=pattern.replace(/\\[^0-9]|\[(?:\\.|[^\]\\])*\]/g,'x');
  const double=atoms.split('|').some(s=>(s.replace(/([+*])\?/g,'$1').match(/[+*?]/g)||[]).length>1);
  if(!pattern||pattern.length>180||/[(){}\\]/.test(atoms)||double&&atoms.split('|').some(s=>{
    if((s.replace(/([+*])\?/g,'$1').match(/[+*?]/g)||[]).length<=1)return false;
    return !/^[^*+?]+?\.\*\?[^*+?]+\.\*\?[^*+?]+$/.test(s)&&!/^x\*[^*+?]+\.[*+]\$?$/.test(s);
  }))
    throw Error('暂不支持复杂正则替换');
  const regex=new RegExp(pattern,'g');
  if(regex.test(''))throw Error('清理规则不能匹配空文本');
  return {regex,double};
}
export function cleanupRule(rule,context={}){
  rule=rule.replace(/\{\{(title|chapter.title|book.name)\}\}/g,(_,name)=>
    String(context[name]||'__missing__').slice(0,120).replace(/[.*+?^${\}()|[\]\\]/g,'\\$&'));
  if(rule.includes('{{'))throw Error('不支持动态清理表达式');
  const capture=rule.match(/^(?:##)?([^#]{1,150})##([^#]{1,150})###$/);
  if(capture){
    const [,pattern,replacement]=capture;
    const simple=pattern.match(/^([^()]*?)\(([^()]+)\)([^()]*)$/);
    if(!simple||/[|]/.test(pattern)||/[+*?]/.test(simple[3][0]||'')||/\$[^1]/.test(replacement))throw Error('不支持此正则提取');
    cleanupPattern(simple[1]+simple[2]+simple[3]);
    const re=new RegExp(pattern);
    return text=>{
      const match=re.exec(text.slice(0,8192));
      return match?replacement.replaceAll('$1',()=>match[1]).trim():'';
    };
  }
  const [pattern,replacement='',extra]=rule.replace(/^##/,'').split('##');
  if(extra!==undefined||replacement.length>100||/\$\d|@js:|<js\b/i.test(rule))throw Error('不支持此替换规则');
  const {regex,double}=cleanupPattern(pattern.replace(/([^\\])\|$/,'$1'));
  return text=>{
    let count=0;
    const sub=()=>{
      if(++count>20000)throw Error('书源替换次数过多');
      return replacement;
    };
    if(double&&text.length>512)return text.split('\n').map(line=>line.length>512?line:line.replace(regex,sub)).join('\n').trim();
    return text.replace(regex,sub).trim();
  };
}
// Only interpolate scalar JSON/selector values and per-catalog variables. Final URLs
// still pass the same origin and public network checks as plain links.
const tokens=/\{\{(\$[^{}]*|@[^{}]+|baseUrl)\}\}|@get:\{(\w+)\}/g;
function expand(expr,root,context){
  return expr.replace(tokens,(_,path,key)=>{
    if(key)return encodeURIComponent(context[key]??'');
    if(path==='baseUrl')return context.baseUrl||'';
    const values=evaluate(root,path.replace(/^@(?!json:|xpath:|css:)/i,''),false,false);
    return encodeURIComponent(String(values[0]??'').slice(0,2048));
  });
}
export function validateRule(rule,list=false){
  if(typeof rule!=='string'||rule.length>2048)throw Error('规则格式或长度无效');
  rule=selectorSyntax(rule);
  if(/(?:@js:|^js:|<js\b|@(?:put|regex):|^:)/i.test(rule))throw Error('含脚本或不支持的表达式');
  const [expr,...cleanup]=rule.split('##');
  if(!expr||list&&cleanup.length)throw Error('不支持此提取规则');
  if(expr.includes('{{')||expr.includes('@get:')){
    const rest=expr.replace(tokens,'');
    if(list||/\{\{|@get:/.test(rest))throw Error('不支持此提取规则');
    for(const [,path] of expr.matchAll(tokens))if(path&&path!=='baseUrl')validateRule(path.replace(/^@(?!json:|xpath:|css:)/i,''));
    if(cleanup.length)cleanupRule(cleanup.join('##'));
    return rule;
  }
  if(cleanup.length)cleanupRule(cleanup.join('##'));
  for(const path of expr.split(/\|\||&&|%%/)){
    const value=path.trim().replace(/^[+-]/,'');
    if(/^(?:@json:|\$)/i.test(value)||value.includes('[*]'))pathParts(value);
    else if(typeof document!=='undefined'&&document.createElement){
      try{readOne(document.createElement('div'),value,list,false);}
      catch{throw Error('不支持此选择器或路径');}
    }
  }
  return rule;
}
export function ruleList(root,rule){
  const reverse=rule.startsWith('-');
  const nodes=evaluate(root,rule.replace(/^[+-]/,''),true,false);
  return reverse?nodes.reverse():nodes;
}
export function ruleText(root,rule,body=false,context={}){
  if(!rule)return '';
  const [expr,...cleanup]=rule.split('##');
  const values=expr.includes('{{')||expr.includes('@get:')?[expand(expr,root,context)]:evaluate(root,expr,false,body);
  let text=values.filter(v=>v!=null&&typeof v!=='object').join(body?'\n\n':'\n').trim();
  if(body&&/<(?:div|p|br|span|article)\b/i.test(text))text=htmlText(text);
  if(cleanup.length)text=cleanupRule(cleanup.join('##'),context)(text);
  return text;
}
