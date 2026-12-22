// Only the Android host can keep a session alive while the page is hidden.
// Bits shared with MainActivity: cloud/LAN transfer, cloud/LAN automatic.
export function createBackgroundSync({host,hidden,storage}){
  let enabled=true,blocked=false,flags=0,last=-1;
  const supported=()=>typeof host()?.syncPolicy==='function';
  function publish(){
    if(!supported())return;
    const next=enabled&&!blocked?flags:0;
    if(next!==last){host().syncPolicy(next);last=next;}
  }
  return {
    async init(){enabled=(await storage.get('backgroundSync'))!==false;publish();},
    get available(){return supported()&&enabled&&!blocked;},
    get allowed(){return !hidden()||this.available;},
    track(channel,transfer,automatic){
      const bit=channel==='cloud'?1:2;
      flags=(flags&~(bit*5))|(transfer?bit:0)|(automatic?bit*4:0);
      publish();
    },
    signal(event,cloud,lan){
      if(event==='stop'){
        blocked=true;publish();cloud.stopBackground();lan.stopBackground();
      }else if(event==='resume'){
        blocked=false;publish();this.refresh();
      }else if(event==='tick'&&this.available&&hidden()){
        if(flags&4)cloud.backgroundTick();
        if(flags&8)lan.backgroundTick();
      }
    },
    html(){
      if(!supported())return '';
      return `<div id="background-sync" class="setting-group">
        <label class="row"><input type="checkbox" data-action="background-switch" ${enabled?'checked':''}> 允许后台同步</label>
        <p>切换应用或锁屏后继续当前同步。已开启的云端自动同步和已配对设备自动同步也会继续。可从通知停止本次后台同步，关闭应用后停止。</p>
        <button class="secondary" data-action="background-notify" ${host().syncNotifications()?'hidden':''}>允许同步通知</button>
      </div>`;
    },
    refresh(){
      const button=document.querySelector('[data-action="background-notify"]');
      if(button&&supported())button.hidden=host().syncNotifications();
    },
    actions:{
      async 'background-switch'(el){
        enabled=el.checked;
        publish();
        await storage.set('backgroundSync',enabled);
      },
      'background-notify'(){host().requestSyncNotifications();}
    }
  };
}
