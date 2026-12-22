import {escapeHtml as e} from './core.mjs';
import {lanRequest} from './platform.mjs';
import {storage} from './storage.mjs';
import {createIdentity,syncSession} from './lan-protocol.mjs';

const label=id=>'拾页 · '+id.slice(-6).toUpperCase();
const button=(action,text,attrs='',style='secondary')=>`<button class="${style}" data-action="lan-${action}" ${attrs}>${text}</button>`;
export function createLanSync({background,idle,atSettings,snapshot,validate,apply,showDialog,closeDialog,dialog,toast}){
  let prefs={enabled:false,auto:false,paired:[]},self,started=false,scanning=false,busy=false;
  let nearby=[],addresses='',message='',pending,attempt=0,nextStart=0;
  const cooldown=new Map();
  const save=()=>storage.set('lanPrefs',prefs);
  const paired=id=>prefs.paired.find(p=>p.id===id);
  let approved=false;
  const autoEnabled=()=>prefs.enabled&&prefs.auto&&prefs.paired.length>0;
  const allowed=()=>prefs.enabled&&background.allowed&&idle()&&
    (document.hidden?(approved||autoEnabled()):(atSettings()||autoEnabled()));
  function html(){
    return `<div id="lan-sync" class="setting-group">
      <div class="row between wrap"><h3>同一网络的设备</h3>${button('toggle',prefs.enabled?'关闭同步':'开启同步',busy?'disabled':'',prefs.enabled?'secondary':'primary')}</div>
      <p>在同一网络的两台设备上打开拾页，双向合并书架、正文、阅读进度、收藏、书签、笔记和书源。阅读偏好各自保留。</p>
      ${prefs.enabled?`<div class="lan-options">
        <label class="row"><input type="checkbox" data-action="lan-auto" ${prefs.auto?'checked':''} ${busy?'disabled':''}>自动同步已配对设备</label>
        <p>双方开启自动同步后，停留在书架或设置页即可同步。仅在可信网络中开启。默认不传播删除，可在云备份中启用删除同步。</p>
        <p id="lan-address"></p><div class="row between wrap"><strong>附近与已配对设备</strong>${button('scan','刷新')}</div>
        <div id="lan-devices"></div>
        <div class="row wrap"><input id="lan-ip" aria-label="对方的 IPv4 地址" placeholder="输入对方的 IPv4 地址" maxlength="15" inputmode="decimal" autocomplete="off">${button('connect','连接',busy?'disabled':'')}</div>
      </div>`:''}
      <div class="row between wrap"><p role="status" id="lan-status"></p><button class="secondary" data-action="lan-abort" hidden>取消同步</button></div>
    </div>`;
  }
  function update(reset=false){
    document.querySelectorAll?.('[data-hint="lan"]').forEach(el=>el.textContent=prefs.enabled?prefs.paired.length+' 台已配对':'已关闭');
    background.track('lan',approved,autoEnabled());
    let root=document.querySelector('#lan-sync');if(!root)return;
    if(reset){root.outerHTML=html();root=document.querySelector('#lan-sync');}
    root.querySelector('#lan-status').textContent=message;
    root.querySelector('[data-action="lan-abort"]').hidden=!busy;
    if(!prefs.enabled)return;
    root.querySelector('#lan-address').textContent=self?'本机 '+label(self.id)+' · '+(addresses||'正在查找网络…'):'正在启动…';
    const devices=root.querySelector('#lan-devices');
    const list=[...nearby,...prefs.paired.filter(p=>!nearby.some(n=>n.id===p.id))];
    const markup=list.map(({id,ip})=>{
      const p=paired(id),attrs=`data-device="${e(id)}" data-ip="${e(ip)}" ${busy?'disabled':''}`;
      return `<div class="lan-device row between wrap"><div><strong>${label(id)}</strong><p>${e(ip)} · ${p?'已配对':'未配对'}${p?' · 上次同步 '+new Date(p.time).toLocaleString():''}</p></div>
        <div class="row">${button('connect',p?'立即同步':'配对并同步',attrs,'primary')}${p?button('forget','解除配对',attrs):''}</div></div>`;
    }).join('')||'<p>等待附近设备… 也可以手动输入对方显示的地址。</p>';
    if(devices.innerHTML!==markup)devices.innerHTML=markup;
    root.querySelector('[data-action="lan-toggle"]').disabled=busy;
    root.querySelector('[data-action="lan-auto"]').disabled=busy;
    root.querySelector('[data-action="lan-connect"]:not([data-ip])').disabled=busy;
  }
  function status(text){message=text;update();}
  function confirmPeer(peer,ip){
    if(document.hidden||!atSettings()||dialog.open)return false;
    return new Promise(resolve=>{
      const timer=setTimeout(()=>{if(pending)closeDialog();},60000);
      pending=()=>{pending=null;resolve(true);closeDialog();};
      dialog.addEventListener('close',()=>{clearTimeout(timer);pending=null;resolve(false);},{once:true});
      const prompt=peer.paired?'<p>已配对设备请求双向同步书库和书源。</p>':
        `<p>请核对两台设备上的数字。确认后会互相传送书籍、进度、笔记和书源。</p><div id="lan-code">${[...String(peer.code)].map(n=>`<span>${e(n)}</span>`).join('')}</div><p>数字不一致或不认识此设备，请取消。</p>`;
      showDialog('确认局域网同步',`<p>${label(peer.id)} · ${e(ip)}</p>`+prompt,
        button('cancel','取消')+button('approve',peer.paired?'开始同步':'数字一致，开始同步','','primary'));
    });
  }
  async function stop(){
    attempt++;approved=false;update();if(pending)closeDialog();
    if(started){started=false;await lanRequest('stop').catch(()=>{});}
    nearby=[];addresses='';
  }
  async function run(ip,initiator,automatic=false,expected=''){
    if(busy||!started||!allowed())return;
    busy=true;const epoch=++attempt;
    const guard=()=>{if(epoch!==attempt||!allowed())throw Error('同步已暂停，请返回书架或设置后重试');};
    const io={read:()=>lanRequest('read'),send:data=>lanRequest('send',data)};
    try{
      status('正在与 '+ip+' 建立连接…');
      if(initiator)await lanRequest('connect',ip);
      const peer=await syncSession({io,self,initiator,automatic,status,validate,
        trusted:peer=>paired(peer.id)?.pub===peer.pub,
        authorize:async peer=>{
          guard();
          if(expected&&expected!==peer.id)throw Error('对方设备已变化，请刷新后重新配对');
          const known=paired(peer.id);
          if(known&&known.pub!==peer.pub)throw Error('设备身份不匹配');
          const accepted=peer.automatic?peer.paired&&prefs.auto:
            (peer.paired&&(initiator||prefs.auto))||await confirmPeer(peer,ip);
          if(!accepted||epoch!==attempt||!background.allowed)return false;
          approved=true;update();
          return true;
        },
        snapshot:()=>{guard();return snapshot();},
        apply:async (data,original)=>{guard();await apply(data,original);}
      });
      guard();
      prefs.paired=[{id:peer.id,pub:peer.pub,ip,time:Date.now()},...prefs.paired.filter(p=>p.id!==peer.id)];
      cooldown.set(peer.id,Date.now()+120000);
      await save();status('同步完成 · '+label(peer.id)+' · '+new Date().toLocaleTimeString());
      if(!peer.automatic)toast('书架、进度和书源已同步');
    }catch(err){
      if(epoch===attempt){
        const msg=/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|connect to/i.test(err.message)?'设备不可达，请确认对方已开启同步且位于同一网络':err.message;
        status('同步未完成 · '+(msg||'请检查网络和配对状态'));
      }
    }finally{
      if(started&&epoch===attempt)await lanRequest('drop').catch(()=>{});
      approved=false;busy=false;update();
    }
  }
  async function scan(){
    if(scanning||busy)return;
    if(!allowed()){if(started)await stop();return;}
    scanning=true;
    try{
      if(!started){
        if(Date.now()<nextStart)return;
        if(!self){
          self=await storage.get('lanIdentity');
          if(!self){self=await createIdentity();await storage.set('lanIdentity',self);}
        }
        await lanRequest('start',self.id);started=true;
        if(!allowed()){await stop();return;}
        status('请在另一台设备上开启局域网同步');
      }
      const [ips,incoming,list]=(await lanRequest('scan')).split('|');
      addresses=ips.replaceAll(',','、');
      nearby=list?list.split(',').map(item=>{const [id,ip]=item.split('@');return {id,ip};}):[];
      update();
      if(incoming){await run(incoming,false);return;}
      if(!prefs.auto)return;
      for(const p of prefs.paired){
        if(self.id>p.id||Date.now()<(cooldown.get(p.id)||0))continue;
        const ip=nearby.find(n=>n.id===p.id)?.ip||p.ip;
        cooldown.set(p.id,Date.now()+30000);
        await run(ip,true,true,p.id);break;
      }
    }catch(err){
      await stop();nextStart=Date.now()+10000;status('暂时无法同步 · '+err.message);
    }finally{scanning=false;}
  }
  async function init(){
    prefs=await storage.get('lanPrefs')||prefs;
    if(prefs.enabled)update(true);
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){
        if(pending||!allowed())stop();
      }else{nextStart=0;scan();}
    });
    window.addEventListener('pagehide',stop);
    setInterval(scan,2000);scan();
  }
  return {html,init,
    get summary(){return prefs.enabled?prefs.paired.length+' 台已配对':'已关闭';},
    backgroundTick:scan,
    stopBackground(){stop().catch(console.error);},
    get busy(){return busy;},refresh(){update();scan();},actions:{
    async 'lan-toggle'(){
      if(busy)return;
      prefs.enabled=!prefs.enabled;nextStart=0;message='';
      if(!prefs.enabled)await stop();
      await save();update(true);scan();
    },
    async 'lan-auto'(el){prefs.auto=el.checked;cooldown.clear();update();await save();scan();},
    'lan-approve'(){pending?.();},'lan-cancel':closeDialog,
    async 'lan-abort'(){await stop();status('已取消本次同步');},
    'lan-scan'(){nextStart=0;scan();},
    async 'lan-connect'(el){
      const ip=el.dataset.ip||document.querySelector('#lan-ip').value.trim();
      if(!ip){status('请先输入对方的 IPv4 地址');return;}
      if(!idle()){status('请等待下载完成后再同步');return;}
      if(!started)await scan();
      if(started)await run(ip,true,false,el.dataset.device);
    },
    async 'lan-forget'(el){
      if(!confirm('解除配对后，双方需要重新核对数字才能同步。已同步的数据将保留。'))return;
      prefs.paired=prefs.paired.filter(p=>p.id!==el.dataset.device);update();
      await save();status('已解除配对');
    }
  }};
}
