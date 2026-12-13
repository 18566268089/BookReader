// Only overlay presentation changes. Never resize, scroll or reflow the text.
export function applyReaderControls(reader,visible){
  reader.classList.toggle('reading-immersive',!visible);
  for(const panel of reader.querySelectorAll('.reader-head,.reader-foot')){
    panel.inert=!visible;
    panel.setAttribute('aria-hidden',String(!visible));
  }
  for(const panel of reader.querySelectorAll('.reader-mini-head,.reader-mini-foot')){
    panel.inert=visible;
    panel.setAttribute('aria-hidden',String(visible));
  }
  const button=reader.querySelector('[data-action="fullscreen"]');
  if(button){
    button.setAttribute('aria-pressed',String(!visible));
    button.title=visible?'隐藏工具栏':'显示工具栏';
    button.setAttribute('aria-label',button.title);
  }
}
