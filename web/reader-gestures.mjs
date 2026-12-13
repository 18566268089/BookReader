export function readerTapAction({x,y,width,height,mode='scroll',dragged=false,selection=false,interactive=false}){
  if(dragged||selection||interactive||width<=0||height<=0)return null;
  if(x>=width*.25&&x<=width*.75&&y>=height*.2&&y<=height*.8)return 'fullscreen';
  if(mode==='page'&&x<width*.22)return 'previous';
  if(mode==='page'&&x>width*.78)return 'next';
  return null;
}

export function readerSwipeAction({dx,dy,duration,width,mode='scroll',selection=false,interactive=false,cancelled=false}){
  if(mode!=='page'||selection||interactive||cancelled||width<=0||duration<0||duration>800)return null;
  const threshold=Math.max(35,Math.min(70,width*.1));
  if(Math.abs(dx)<threshold||Math.abs(dx)<Math.abs(dy)*1.5)return null;
  return dx<0?'next':'previous';
}

export function readerVolumeAction({direction,reading=false,immersive=false,dialogOpen=false,editing=false}){
  if(!reading||!immersive||dialogOpen||editing)return null;
  return direction===-1?'previous':direction===1?'next':null;
}
