import {escapeHtml as e} from './core.mjs';

const icons={
more:'M5 12h.2M12 12h.2M19 12h.2',
shelf:'M3 4h4v16H3zM10 4h3v16h-3zM16 5l3-1 3 15-3 1zM3 8h4',
book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
store:'M3 9l2-6h14l2 6q0 5-4.5 2Q14 14 12 11q-2.5 3-4.5 0Q3 14 3 9ZM5 13v8h14v-8M10 21v-5h4v5M3 9h18',
plus:'M5 12h14M12 5v14',minus:'M5 12h14',
note:'M18 12v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h7M9 12 18 3q1-1 2 0l1 1q1 1 0 2l-9 9-4 1zM16 5l3 3',
settings:'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h10M18 18h2M17 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M11 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
gear:'M9 4l1-2h4l1 2 2 1 2-.2 2 3-1 2v4l1 2-2 3-2-.2-2 1-1 2h-4l-1-2-2-1-2 .2-2-3 1-2v-4L3 8l2-3 2 .2zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
search:'M17 10.5a6.8 6.8 0 1 1-13.6 0 6.8 6.8 0 1 1 13.6 0M15.5 15.5l5 5',
back:'M15 5l-7 7 7 7',right:'M9 6l6 6-6 6',down:'M6 9l6 6 6-6',arrow:'M4 12h15m-6-6 6 6-6 6',x:'M6 6l12 12M6 18 18 6',
check:'M4 12l5 5L20 6',mark:'M6 3h12v18l-6-4-6 4z',heart:'M12 20 4 12C-2 5 7 0 12 7 17 0 26 5 20 12Z',
cloud:'M6 18a4.5 4.5 0 0 1-.5-9A7 7 0 0 1 19 10a4.1 4.1 0 0 1-.6 8H6M9 12l2 2 4-4',
sync:'M20 9A8 8 0 0 0 5 8L3 10m0-5v5h5M4 15a8 8 0 0 0 15 1l2-2m0 5v-5h-5',
lan:'M2 9q10-10 20 0M5 13q7-7 14 0M8 17q4-4 8 0M12 20h.1',
menu:'M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5',
sort:'M7 4v16m-4-4 4 4 4-4M17 20V4m-4 4 4-4 4 4',
link:'M9 8l3-3a5 5 0 0 1 7 7l-3 3M15 16l-3 3a5 5 0 0 1-7-7l3-3M8 16l8-8',
file:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4',folder:'M3 6h6l2 2h10v12H3z',
up:'M12 16V3M7 8l5-5 5 5M4 15v5h16v-5',download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
history:'M4 9a8.5 8.5 0 1 1 0 6M3 4v6h6M12 7v5l4 2',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
device:'M2 5h12v12H2zM6 20h5M17 8h5v12h-5z',
head:'M3 14v-2a9 9 0 0 1 18 0v2M3 13h4v7H5q-2 0-2-2zM21 13h-4v7h2q2 0 2-2z',
sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
moon:'M20 15a9 9 0 1 1-11-11q-4 13 11 11z',
eye:'M2 12q10-14 20 0-10 14-20 0zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
alert:'M12 3 2 20h20zM12 9v5m0 3v.1',pause:'M9 5v14M15 5v14',play:'M7 4l13 8-13 8z',
expand:'M4 9V4h5M15 4h5v5M4 15v5h5M20 15v5h-5',
pin:'M17 5a7 7 0 0 1 1 10l-6 7-6-7a7 7 0 0 1 11-10M14 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
bell:'M5 15V9a7 7 0 0 1 14 0v6l2 3H3zM10 21h4',mic:'M9 6a3 3 0 1 1 6 0v5a3 3 0 1 1-6 0zM5 10a7 7 0 0 0 14 0M12 17v4',
pen:'M5 19l2-5L17 4l3 3-10 10zM3 21h18',
leaf:'M4 18Q0 4 21 3q0 20-17 15zM3 21 15 9',
info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5M12 7v.3',
tag:'M3 3h9l9 9-9 9-9-9zM8 8h.1',
grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
mic2:'M4 9v6M8 6v12M12 3v18M16 7v10M20 9v6'};

const alias={list:'menu',bookmark:'mark',close:'x',full:'expand',audio:'head',star:'heart'};
export function icon(name){
  if(name==='font')return '<b class="type-icon" aria-hidden="true">Aa</b>';
  return `<svg class="ico ${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[alias[name]||name]||icons.book}"/></svg>`;
}
export const btn=(action,label,ico,cls='secondary',attrs='')=>`<button class="${cls}" data-action="${action}" ${attrs}>${ico?icon(ico):''}${label}</button>`;
export const ib=(action,label,ico,attrs='')=>btn(action,'',ico,'icon-btn',`title="${label}" aria-label="${label}" ${attrs}`);
export const row=(action,label,ico,hint='',attrs='')=>btn(action,`<i>${icon(ico)}</i><span class="grow">${label}</span><small>${hint}</small>${icon('right')}`,null,'option',attrs);
export const brand='<span class="brand"><img src="./brand.svg" alt="">拾页</span>';
export const meter=value=>`<span class="meter"><i style="width:${Number(value)||0}%"></i></span>`;
export function cover(book,index){
  const hash=Array.from(book.title).reduce((n,c)=>(n*31+c.codePointAt(0))>>>0,0);
  const id=book.demo?0:(index??hash)%9;
  const ink=['#103e37','#f5ecd8','#563521','#76322b','#183f42','#fbebb6','#703e39','#f5ecd8','#1d3540'][id];
  return `<span class="cover" aria-hidden="true" style="background-image:url(./cover-${id}.svg);color:${ink}">
    <b class="${book.title.length>5?'long':''}">${e(book.title)}</b><small>${e(book.author||'')}</small></span>`;
}
export const searchBox=(id,value,label)=>`<div class="search-box">${icon('search')}<input id="${id}" type="search" aria-label="${label}" placeholder="${label}" value="${e(value)}"></div>`;
