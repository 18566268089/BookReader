import {safeHttpUrl} from './core.mjs';

// Reuse successful search/detail responses for directory import. Never cache errors.
export class SearchPageCache{
  constructor(){this.pages=new Map();this.characters=0;}
  remember(requested,response){
    if(typeof response?.html!=='string'||response.html.length>4*1024*1024)return;
    const final=safeHttpUrl(response.url||requested),request=safeHttpUrl(requested);
    this.forget(final);
    this.pages.set(final,{response:{...response,url:final},requested:request});
    this.characters+=response.html.length;
    while(this.pages.size>12||this.characters>8*1024*1024)this.forget(this.pages.keys().next().value);
  }
  forget(key){const item=this.pages.get(key);if(item){this.characters-=item.response.html.length;this.pages.delete(key);}}
  get(url){
    const key=safeHttpUrl(url);
    return this.pages.get(key)?.response||[...this.pages.values()].find(p=>p.requested===key)?.response;
  }
  async fetch(url,fetchPage){
    const cached=this.get(url);if(cached)return cached;
    const response=await fetchPage(url);this.remember(url,response);return response;
  }
}
