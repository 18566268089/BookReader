// Recognise a small, declarative subset of common Legado idioms. No eval, JS VM or cookies.
export function objectOptions(value){
  if(typeof value!=='string')return value;
  try{return JSON.parse(value);}catch{
    return JSON.parse(value.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,s=>
      s[0]==='"'?s:'"'+s.slice(1,-1).replace(/\\'/g,"'").replace(/"/g,'\\"')+'"')
      .replace(/([{,]\s*)([a-zA-Z_]\w*)\s*:/g,'$1"$2":').replace(/,\s*}/g,'}'));
  }
}

export function searchTemplate(input){
  return input.trim().replaceAll('{{source.getKey().match(/([^\\#]+)/)[1];}}','{{baseUrl}}')
    .replace(/^\{\{\s*cookie\.removeCookie\(source\.getKey\(\)\)\s*\}\}\s*/,'')
    .replace(/\{\{\s*(?:source\.getKey\(\)|source\.key|baseUrl)\s*\}\}/gi,'{{baseUrl}}')
    .replace(/\{\{\s*(?:encodeURIComponent\(key\)|java\.encodeURI\(key\)|key)\s*\}\}/gi,'{{key}}')
    .replace(/\{\{\s*page\s*\}\}/gi,'{{page}}')
    .replace(/\{\{\s*page\s*-\s*1\s*\}\}/gi,'0')
    .replace(/<([^<>"']*?),[^<>"']*?>/g,(_,first)=>first);
}

export function selectorSyntax(value){
  // Translate only complete, recognised expressions to equivalent selectors.
  return value.trim().replaceAll('{{source.getKey().match(/([^\\#]+)/)[1];}}','{{baseUrl}}').replace(/^@js:\s*var title\s*=\s*result(?:\.parentNode\(\))+;\s*result\s*=\s*title\.select\(['"]h\d['"]\)\.text\(\)\s*\+\s*['"][：:]['"]\s*\+\s*result\.text\(\)\s*;?$/,'text')
    .replace(/(?:@js:\s*|<js>\s*)(?:return\s+)?result\.trim\(\);?\s*(?:<\/js>)?$/i,'')
    .replace(/^(?:@js:|<js>)\s*(?:return\s+)?result\.(?:text|ownText|html)\(\);?\s*(?:<\/js>)?$/i,
      s=>s.match(/result\.(\w+)/)[1])
    .replace(/^(?:@js:|<js>)\s*(?:return\s+)?result\.attr\(['"]([\w-]+)['"]\);?\s*(?:<\/js>)?$/i,'$1')
    .replace(/^@jsonpath:/i,'@json:')
    .replace(/^([+-]?)@?css:/i,'$1@css:');
}

export function pickNodes(nodes,spec){
  const omit=spec.startsWith('!');
  const selected=new Set();
  for(const part of spec.replace(/^!/,'').split(',')){
    const [from,to,stride]=part.split(':');
    const offset=n=>n<0?nodes.length+Number(n):Number(n);
    if(to===undefined){selected.add(offset(from));continue;}
    const step=Number(stride||1);
    if(!Number.isSafeInteger(step)||!step)throw Error('无效的节点步长');
    const begin=from?offset(from):step>0?0:nodes.length-1;
    const end=to?offset(to):step>0?nodes.length:-1;
    for(let i=Math.max(-1,Math.min(begin,nodes.length));i>=0&&i<nodes.length&&(step>0?i<end:i>end);i+=step)selected.add(i);
  }
  return omit?nodes.filter((_,i)=>!selected.has(i)):[...selected].map(i=>nodes[i]).filter(Boolean);
}
