import {storage} from './storage.mjs';
import {escapeHtml as e} from './core.mjs';
import {bridge,checkRelease,openRepository} from './github.mjs';
import {syncCloud,downloadBook,restoreSnapshot,snapshotPattern} from './cloud.mjs';
import {version} from './release.mjs';
import {ib,row,icon} from './ui.mjs';
const get=id=>document.getElementById(id);
const button=(id,text,primary=false)=>`<button class="${primary?'primary':'secondary'}" data-action="cloud-${id}">${text}</button>`;
export function cloudControls({background,idle,library,apply,validate,toast,confirmChange}){
  let config={},secrets={},state={},message='',updateText='',available,busy=false,checking=false,started=false;
  const saveState=()=>storage.set('cloudState',state);
  const status=text=>{message=text;if(get('cloud-status'))get('cloud-status').textContent=text;};
  const summary=()=>busy?'同步处理中':!config.repo?'同步中心':config.paused?'已暂停自动同步':state.last?'已同步 '+new Date(state.last).toLocaleDateString():'尚未同步';
  function html(){
    const check=(name,text,def=false)=>`<label class="switch">${text}<input type="checkbox" id="cloud-${name}" ${(config[name]??def)?'checked':''}></label>`;
    const sub=(id,name,ico,hint='')=>row('prefs',name,ico,hint,`data-pref="${id}"`);
    const password=(id,label,hint)=>`<label for="cloud-${id}">${label}</label>
      <div class="secret"><input id="cloud-${id}" placeholder="${hint}" type="password" autocomplete="new-password">${ib('cloud-reveal','显示或隐藏'+label,'eye','aria-pressed="false"')}</div>`;
    return `<div id="cloud">
      <section class="cloud-home">
        <div class="row between wrap">${icon('cloud')}<div class="grow"><h3>${e(config.repo||'尚未连接私有仓库')}</h3>
          <small>${state.last?'上次同步 '+new Date(state.last).toLocaleString():'阅读偏好保留在本机'}</small></div>
          ${secrets.token?button('sync','立即同步',true):''}</div>
        ${sub('connection','连接设置','cloud',secrets.token?'已配置':'去连接')}
        ${check('auto','自动同步书架和阅读进度')}
        ${check('paused','隐私模式，暂停自动云同步')}
        ${sub('options','备份内容','settings',config.includeBooks?'含本地正文':'')}
        ${sub('history','历史快照','history',(config.weekly??true)?'每周保留 5 份':'')}
        ${sub('overwrite','恢复与覆盖','download')}
        ${config.repo?`<div class="row wrap">${button('save','保存设置',true)}${button('forget','清除本机配置')}</div>`:''}
      </section>
      <section class="connection">
        <label for="cloud-repo">私有仓库</label><input id="cloud-repo" placeholder="用户名/仓库名" value="${e(config.repo||'')}" autocomplete="off" autocapitalize="none" spellcheck="false">
        <p>填写仓库路径，例如 username/BookReader-backup。请勿填写令牌名称。</p>
        ${password('token','访问令牌',secrets.token?'留空沿用已保存令牌':'此仓库的 Contents 读写权限')}
        ${password('pass','加密口令',secrets.passphrase?'留空沿用原口令':'至少 12 个字符，各设备一致')}
        <p>请妥善保管口令，遗失后无法解密。更换仓库需重新输入凭据。测试连接不会修改云端。</p>
        ${check('remember','使用系统保护在本机记住凭据')}
        <div class="row wrap">${button('test','测试连接')}${button('save','保存设置',true)}</div>
      </section>
      <section class="options">
        <div class="sync-card">${icon('lock')}<h3>默认加密同步</h3><p>书架、进度、书签、笔记、收藏和书源。阅读偏好保留在本机。</p></div>
        ${check('includeBooks','备份导入的 TXT / EPUB 正文')}
        ${check('includeCache','备份在线书籍及已下载的章节')}
        ${check('weekly','每周快照，最近保留 5 份',true)}
        ${check('deletes','同步删除和取消收藏（含局域网，保留 30 天）')}
        <p>未备份正文的本地书只能恢复记录，需重新导入同一版本。关闭正文备份不会删除已有云端副本。</p>
        ${button('save','保存设置',true)}
      </section>
      <section class="history"><p>快照使用同一加密口令。选择快照后可确认恢复。</p>
        ${button('list','获取历史快照',true)}<div id="cloud-history"></div></section>
      <section class="overwrite"><p>覆盖前保存一份本机还原点。恢复后暂停自动云同步，请核对结果再开启。</p>
        <div class="menu-actions">${button('pull','云端覆盖本机')}${button('push','本机覆盖云端')}${button('undo','恢复本机还原点')}</div>
      </section>
      <div class="row wrap cloud-feedback"><span id="cloud-status" class="grow" role="status">${e(message)}</span>${button('cancel','取消同步')}</div>
    </div>`;
  }
  function updates(){
    return `<section id="reader-updates"><div class="about">${icon('download')}<h3>当前版本 v${version}</h3></div>
      <p>从 GitHub Releases 获取稳定版。${window.BookReaderNative?'安装前需系统确认。':globalThis.location?.origin==='https://bookreader.invalid'?'校验签名后会询问是否退出并更新。':'Windows 浏览器版安装后，重启阅读器服务生效。'}</p>
      <label class="row"><input type="checkbox" data-action="cloud-auto-update" ${state.updates!==false?'checked':''}>启动时自动检查更新</label>
      <div class="row wrap">${button('check','检查更新')}${available?button('install',window.BookReaderNative||available.portable?'下载并安装 v'+available.version:'下载 Windows 便携版',true):''}</div>
      <p role="status" id="update-status">${e(updateText)}</p></section>`;
  }
  let transferring=false,probing=false;
  const autoEnabled=()=>!!(started&&config.auto&&!config.paused&&secrets.token);
  function refresh(){
    background.track('cloud',transferring,autoEnabled());
    document.querySelectorAll?.('[data-sync-label]').forEach(el=>el.textContent=summary());
    document.querySelectorAll?.('[data-hint="sync"]').forEach(el=>el.textContent=config.repo?summary():'');
    document.querySelectorAll?.('[data-hint="cloud"]').forEach(el=>el.textContent=config.repo?'已配置':'未配置');
    if(get('cloud')){
      get('cloud').classList.toggle('busy',busy);
      get('cloud').querySelectorAll('button,input').forEach(el=>{el.disabled=busy;});
      const cancel=get('cloud').querySelector('[data-action="cloud-cancel"]');
      cancel.hidden=!busy;cancel.disabled=false;
      get('cloud-status').textContent=message||get('cloud-status').textContent;
    }
  }
  function readInputs(){
    const repo=get('cloud-repo').value.trim(),same=repo===config.repo;
    const token=get('cloud-token').value.trim()||(same?secrets.token:'');
    const passphrase=get('cloud-pass').value||(same?secrets.passphrase:'');
    const flags=Object.fromEntries(['auto','paused','remember','weekly','deletes','includeBooks','includeCache'].map(k=>[k,get('cloud-'+k).checked]));
    return {config:{repo,...flags},secrets:{token,passphrase}};
  }
  let cancel=false;
  async function execute(fn,transfer=false){
    if(busy)return;
    get('cloud')?.classList.remove('failed');
    busy=true;transferring=transfer;cancel=false;refresh();
    try{await fn();}
    catch(err){get('cloud')?.classList.add('failed');status(err.message||'同步未完成');if(get('cloud'))toast(message);}
    finally{busy=false;transferring=false;refresh();}
  }
  function guard(){
    if(cancel||!background.allowed||!idle())throw Error('同步已中止，请停留在书架或设置页重试');
  }
  async function save(){
    const next=readInputs();
    if(!next.secrets.token||next.secrets.passphrase?.length<12||!next.secrets.passphrase)throw Error('请填写令牌及至少 12 个字符的口令');
    status('正在验证私有仓库…');
    await openRepository({...next.config,...next.secrets});
    if(next.config.remember)next.config.vault=(await bridge('seal',{value:JSON.stringify(next.secrets)})).value;
    await storage.set('cloudConfig',next.config);
    if(config.repo!==next.config.repo)state.last=0;
    config=next.config;secrets=next.secrets;state.etag='';
    await saveState();status('设置已保存，返回云备份页可立即同步');
    if(get('cloud'))get('cloud').outerHTML=html();
  }
  async function check(manual=false){
    if(checking||(!manual&&(state.updates===false||Date.now()-(state.checked||0)<21600000)))return;
    checking=true;updateText='正在检查新版本…';
    if(get('update-status'))get('update-status').textContent=updateText;
    try{
      available=await checkRelease();state.checked=Date.now();await saveState();
      updateText=available?'发现新版本 v'+available.version:'当前已是最新稳定版';
      if(available&&!manual)toast(updateText+'，请前往偏好设置更新');
    }catch(err){updateText=err.message;}
    finally{checking=false;if(get('reader-updates'))get('reader-updates').outerHTML=updates();}
  }
  async function restore(data){
    guard();
    if(document.hidden)throw Error('请回到前台确认恢复备份');
    if(!await confirmChange('覆盖本机书库？','将用所选备份替换本机书库和书源，共 '+data.books.length+' 本书。覆盖前会建立还原点，并暂停自动云同步。','确认恢复')){status('已取消恢复');return;}
    guard();
    const old=library();await storage.set('cloudUndo',old);
    config.auto=false;await storage.set('cloudConfig',config);
    await apply(data,old,true);state.etag='';await saveState();status('本地书库已恢复，自动云同步已关闭');
  }
  async function run(mode='merge',automatic=false,path){
    guard();
    if(!secrets.token)throw Error('请先保存仓库、访问令牌和加密口令');
    status('正在连接 GitHub…');
    const api=await openRepository({...config,...secrets},(op,args)=>{
      guard();return bridge(op,args);
    });
    const opts={...config,...secrets,mode,guard,progress:text=>{guard();status(text);}};
    if(mode==='list'){
      const files=(await api.list()).filter(f=>snapshotPattern.test(f.path)).reverse();
      if(get('cloud-history'))get('cloud-history').innerHTML=files.map(f=>`<button class="secondary" data-action="cloud-restore" data-path="${e(f.path)}">恢复 ${e(f.path.slice(10,-5))}</button>`).join('');
      status(files.length?'选择快照恢复':'暂无历史快照');return;
    }
    if(path){await restore(await restoreSnapshot(api,path,{...opts,original:library()},validate));return;}
    const original=library(),data=structuredClone(original);
    const revision=await storage.get('libraryRevision');
    if(!config.deletes)data.deleted={};
    if(mode==='push'&&document.hidden)throw Error('请回到前台确认覆盖云端');
    if(mode==='push'&&!await confirmChange('用本机覆盖云端？','云端独有书籍会从最新备份中移除。','确认覆盖')){status('已取消覆盖');return;}
    if(automatic&&revision&&revision===state.revision&&Date.now()-(state.lastFull||0)<86400000)opts.etag=state.etag;
    let etag='';
    opts.onVersion=value=>{etag=value||'';};
    const merged=await syncCloud(api,data,opts,validate);
    guard();
    if(mode==='pull'){await restore(merged);return;}
    if(merged){
      if(!config.deletes)merged.deleted=original.deleted;
      await apply(merged,original,false);
      state.etag=etag;state.lastFull=Date.now();
    }else if(!opts.etag){status('本地没有可上传的书籍或书源，未创建云备份');return;}
    state.revision=revision;state.last=Date.now();
    await saveState();status('同步完成 · '+new Date().toLocaleString());
  }
  let lastProbe=0,lastPush=0;
  async function auto(){
    const ready=()=>autoEnabled()&&!busy&&idle()&&background.allowed&&!document.querySelector?.('.preferences[data-pref="connection"],.preferences[data-pref="options"],#cloud.dirty');
    if(probing||!ready()||Date.now()-lastProbe<60000)return;
    probing=true;
    try{
      const revision=await storage.get('libraryRevision'),now=Date.now();
      const dirty=revision!==state.revision;
      if(!ready()||dirty&&(now-revision<60000||now-lastPush<180000))return;
      lastProbe=now;if(dirty)lastPush=now;
      await execute(()=>run('merge',true),true);
    }finally{probing=false;}
  }
  async function init(){
    config=await storage.get('cloudConfig')||{};state=await storage.get('cloudState')||{};
    if(config.vault){
      try{secrets=JSON.parse((await bridge('unseal',{value:config.vault})).value);}
      catch{message='无法读取本机凭据，请重新填写';}
    }
    started=true;
    if(get('cloud')){get('cloud').outerHTML=html();get('reader-updates').outerHTML=updates();}
    refresh();
    const wake=()=>setTimeout(()=>{if(!document.hidden){auto().catch(console.error);if(window.BookReaderNative||location.protocol==='http:'||location.origin==='https://bookreader.invalid')check();}},5000);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)wake();});
    wake();setInterval(()=>auto().catch(console.error),15000);
  }
  return {html,updates,refresh,init,
    get summary(){return summary();},get repository(){return config.repo?'已配置':'未配置';},
    backgroundTick(){auto().catch(console.error);},
    stopBackground(){if(transferring){cancel=true;status('后台同步已停止');}},
    get busy(){return busy;},get deletes(){return !!config.deletes;},
    async fetchBook(book){
      if(!secrets.token)throw Error('请在偏好设置中连接原备份仓库');
      const full=await downloadBook(await openRepository({...config,...secrets}),book,secrets);
      validate({version:1,books:[full],bookSources:[]});return full;
    },
    actions:{
      'cloud-reveal'(el){
        const input=el.previousElementSibling;
        input.type=input.type==='password'?'text':'password';
        el.setAttribute('aria-pressed',input.type==='text');
      },
      'cloud-save':()=>execute(save),
      'cloud-test':()=>execute(async()=>{const x=readInputs();await openRepository({...x.config,...x.secrets});status('已连接私有仓库，写入权限将在首次备份时验证');}),
      'cloud-forget':()=>execute(async()=>{
        if(!await confirmChange('清除本机配置？','将移除本机云备份设置及凭据。云端数据和本地书架将保留。','确认清除'))return;
        config={};secrets={};await storage.set('cloudConfig',null);state.etag='';state.last=0;await saveState();
        status('已清除本机配置');get('cloud').outerHTML=html();
      }),
      'cloud-sync':()=>execute(()=>run(),true),'cloud-push':()=>execute(()=>run('push'),true),
      'cloud-pull':()=>execute(()=>run('pull'),true),'cloud-list':()=>execute(()=>run('list')),
      'cloud-restore':el=>execute(()=>run('restore',false,el.dataset.path),true),
      'cloud-undo':()=>execute(async()=>{const data=await storage.get('cloudUndo');if(!data)throw Error('暂无还原点');await restore(validate(data));}),
      'cloud-cancel':()=>{cancel=true;status('正在取消…');},
      'cloud-auto-update':async el=>{state.updates=el.checked;await saveState();},
      'cloud-check':()=>check(true),
      async 'cloud-install'(el){
        if(!available)return;
        if(!window.BookReaderNative&&!available.portable){const a=document.createElement('a');a.href=available.url;a.rel='noreferrer';a.click();return;}
        if(available.windowsKind&&(busy||!idle())){toast('请先完成正在进行的同步或下载');return;}
        el.disabled=true;
        try{
          get('update-status').textContent='正在下载并校验安装包…';
          await bridge('install',available);updateText=window.BookReaderNative?'下载已完成，请按系统提示授权并安装':available.windowsKind?'校验完成，正在启动更新…':'新版已安装，请关闭阅读器服务并重新启动便携版';
        }catch(err){updateText=err.message;}
        finally{el.disabled=false;if(get('update-status'))get('update-status').textContent=updateText;}
      }
    }};
}
