export function pageCountForExtent(extent,stride,gap){
  return stride>0?Math.max(1,Math.ceil((extent+gap-1)/stride)):1;
}
export function pageIndexForRatio(ratio,count){
  return Math.round(Math.max(0,Math.min(1,Number(ratio)||0))*Math.max(0,count-1));
}
export class ReaderPagination{
  constructor(viewport){this.viewport=viewport;this.content=viewport.querySelector('.reader-pages');this.index=0;this.count=1;}
  get enabled(){return this.viewport.closest('.reader').dataset.mode==='page';}
  get ratio(){return this.enabled?(this.count>1?this.index/(this.count-1):1):(this.viewport.scrollHeight>this.viewport.clientHeight?this.viewport.scrollTop/(this.viewport.scrollHeight-this.viewport.clientHeight):1);}
  layout(ratio=0){
    this.stopAnimation();
    this.content.style.transform='';
    this.viewport.scrollLeft=0;
    if(!this.enabled){this.viewport.scrollTop=(this.viewport.scrollHeight-this.viewport.clientHeight)*ratio;return;}
    this.viewport.scrollTop=0;
    this.stride=this.viewport.clientWidth;
    const gap=parseFloat(getComputedStyle(this.content).columnGap)||0;
    this.count=pageCountForExtent(this.content.scrollWidth,this.stride,gap);
    this.go(pageIndexForRatio(ratio,this.count));
  }
  stopAnimation(){this.animation?.cancel();this.animation=null;}
  animate(from,to){
    if(!this.content.animate||globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
    this.animation=this.content.animate([{transform:from},{transform:to}],{duration:240,easing:'cubic-bezier(.22,.61,.36,1)'});
    const animation=this.animation;
    animation.onfinish=()=>{if(this.animation===animation)this.animation=null;};
  }
  go(index,animated=false){
    const from=animated?(getComputedStyle(this.content).transform||this.content.style.transform||'translateX(0px)'):null;
    this.stopAnimation();
    this.index=Math.max(0,Math.min(this.count-1,index));
    this.content.style.transform=`translateX(${-this.index*this.stride}px)`;
    this.viewport.scrollLeft=0;this.viewport.scrollTop=0;
    if(animated)this.animate(from,this.content.style.transform);
  }
  animateEntry(direction){
    if(!this.enabled||!direction)return;
    this.stopAnimation();
    this.animate(`translateX(${(-this.index+direction)*this.stride}px)`,this.content.style.transform);
  }
  turn(direction){
    const next=this.index+direction;
    if(next<0||next>=this.count)return false;
    this.go(next,true);return true;
  }
  reveal(element){
    if(!this.enabled){element.scrollIntoView({block:'center'});return;}
    // A paragraph can span several columns; the first rect identifies its start.
    const rect=element.getClientRects()[0];if(!rect)return;
    const origin=this.content.getBoundingClientRect().left;
    this.go(Math.floor((rect.left-origin+1)/this.stride));
  }
}
