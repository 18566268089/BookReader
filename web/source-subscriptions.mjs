import {safeHttpUrl,uid} from './core.mjs';
import {previewSources,sourceLimit} from './legado.mjs';

export const day=86400000;
export function subscriptionUrl(input){
  const url=new URL(safeHttpUrl(input.trim()));
  if(url.protocol!=='https:'||url.port||/[?&](token|access_token|password|auth|key|apikey)=/i.test(url.search))
    throw Error('请使用不含凭据、标准端口的 HTTPS 书源链接');
  return url.href;
}
export function makeSubscription(link,name,interval){
  const url=subscriptionUrl(link);
  return {id:uid(),name:name.trim().slice(0,60)||new URL(url).hostname,url,interval:[1,3,7].includes(interval)?interval:1,
    auto:true,last:0,owned:[],message:'尚未更新'};
}
export function due(feed,now=Date.now()){
  return feed.auto&&now-feed.last>=feed.interval*day;
}

// A feed may change only entries it added and that the reader has not edited.
// Removed entries remain tombstoned locally, even if still listed upstream.
export function applySubscription(feed,text,list,now=Date.now()){
  const rows=previewSources(text,list);
  if(!rows.some(row=>row.source))throw Error('没有兼容的文字书源，保留原有规则');
  const next=list.slice(),owned=new Map(feed.owned.map(o=>[o.url,o]));
  let added=0,updated=0,skipped=0;
  for(const {source,previous} of rows){
    if(!source){skipped++;continue;}
    const entry=owned.get(source.url);
    if(entry){
      if(!previous||entry.id!==previous.id||entry.version!==previous.updatedAt){skipped++;continue;}
      if(previous.name===source.name&&JSON.stringify(previous.legado)===JSON.stringify(source.legado))continue;
      next[next.indexOf(previous)]={...source,id:previous.id,enabled:previous.enabled,updatedAt:now};
      owned.set(source.url,{...entry,version:now});updated++;
    }else if(!previous&&next.length<sourceLimit&&owned.size<500){
      next.push({...source,updatedAt:now});
      owned.set(source.url,{url:source.url,id:source.id,version:now});added++;
    }else skipped++;
  }
  return {next:added||updated?next:list,feed:{...feed,owned:[...owned.values()],last:now,
    message:'新增 '+added+' · 更新 '+updated+' · 跳过 '+skipped}};
}
