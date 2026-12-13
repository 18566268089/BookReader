export const DEVICE_SIZES={'390x844':[390,844],'360x800':[360,800],'412x915':[412,915]};
export function previewSize(preset,rotated=false){const size=DEVICE_SIZES[preset]||DEVICE_SIZES['390x844'];return rotated?[size[1],size[0]]:[...size];}
export function previewScale(width,height,availableWidth,availableHeight){return Math.max(0.01,Math.min(1,(availableWidth-40)/(width+24),(availableHeight-40)/(height+24)));}

if(typeof document!=='undefined'){
  const stage=document.querySelector('#preview-stage'),shell=document.querySelector('#device-shell'),space=document.querySelector('#device-space'),frame=document.querySelector('#reader-frame'),select=document.querySelector('#device-size'),rotate=document.querySelector('#rotate');
  let rotated=false;
  function resize(){
    const [width,height]=previewSize(select.value,rotated),scale=previewScale(width,height,stage.clientWidth,stage.clientHeight);
    frame.style.width=width+'px';frame.style.height=height+'px';
    shell.style.width=width+24+'px';shell.style.height=height+24+'px';shell.style.transform=`scale(${scale})`;
    space.style.width=(width+24)*scale+'px';space.style.height=(height+24)*scale+'px';
    document.querySelector('#device-info').textContent=`${width} × ${height} · 缩放 ${Math.round(scale*100)}%`;
    rotate.setAttribute('aria-pressed',String(rotated));
  }
  select.addEventListener('change',resize);
  rotate.addEventListener('click',()=>{rotated=!rotated;resize();});
  // Reload only the embedded reader; retain viewport selection and orientation.
  document.querySelector('#reload').addEventListener('click',()=>frame.contentWindow.location.reload());
  new ResizeObserver(resize).observe(stage);resize();
}
