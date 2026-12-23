import {escapeHtml as e} from './core.mjs';
import {btn} from './ui.mjs';
import {sampleFor} from './source-picks.mjs';
import {orderedSources,probeSource,recordCheck,runChecks,stages} from './source-health.mjs';
import {makeSubscription,applySubscription,due,day} from './source-subscriptions.mjs';

export function sourceManager({storage,getSources,save,refresh,showDialog,toast,fetchPage}){
  let settings={autoSort:true,disable:true,scheduled:false,lastCheck:0,feeds:[],health:{}};
  let task=null;
  const persist=()=>storage.set('sourcePreferences',settings);
  const health=s=>settings.health[s.id]?.url===s.url?settings.health[s.id]:null;
  const order=list=>orderedSources(list,settings.health,settings.autoSort);
  const el=id=>globalThis.document?.getElementById('source-'+id);
  const option=(key,text)=>`<label><input type="checkbox" data-action="source-option" data-key="${key}" ${settings[key]?'checked':''}> ${text}</label>`;
  const checkBusy=()=>{if(task)throw Error('有书源任务正在进行，请稍候');};
  const date=time=>time?new Date(time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'未检测';
  function summary(s){
    const h=health(s);
    return !h?'':h.ok?'可用 · '+h.ms+' ms':(h.paused&&!s.enabled?'自动停用 · ':'')+stages[h.stage]+(h.hard?'失败 '+h.failures+' 次':'待确认');
  }
  function checks(){
    const list=getSources();
    const rows=list.map(s=>{
      const h=health(s),i=task?.progress?.get(s.id);
      return `<section class="probe-row"><div class="row between"><strong>${e(s.name)}</strong>
        ${btn('source-recheck','单测',null,'link-btn',`data-id="${e(s.id)}" ${task?'disabled':''}`)}</div>
        <div class="probe-stages">${stages.map((name,n)=>{
          const step=i??h?.stage;
          const state=step>n?'pass':step!==n?'wait':i!=null?'running':h?.hard?'fail':'unknown';
          return `<span class="${state}">${name} ${({pass:'✓',wait:'—',running:'…',fail:'×',unknown:'?'})[state]}</span>`;
        }).join('')}</div>
        <small>${e(i!=null?'检测中…':h?[summary(s),h.title||h.query,h.message,date(h.at)].join(' · '):'建议样书《'+sampleFor(s)+'》')}${s.enabled?'':' · 已停用'}</small></section>`;
    }).join('');
    return rows||'<p>先从推荐书源中添加，或导入阅读 3.0 规则。</p>';
  }
  function panel(){
    const running=task?.progress;
    showDialog('书源检测',`<div class="probe-controls">
      <label for="source-query">检测书名</label><input id="source-query" placeholder="留空使用各站样书" maxlength="100">
      <p class="help">每站搜索一次，检查目录并试读首章。未找到样书或网络异常不会停用书源。</p>
      ${option('autoSort','优先搜索检测可用、响应快的书源')}
      ${option('disable','连续 3 次确认失效后自动停用')}
      ${option('scheduled','每 7 天自动检测已启用书源（应用打开时）')}
      <div id="source-run">${runButtons(running)}</div></div>
      <div id="source-checks">${checks()}</div>`);
  }
  function runButtons(running){
    return running?btn('source-stop','停止检测 · '+task.done+' / '+task.total,null,'secondary wide'):
      btn('source-run','检测全部书源','check','primary wide',!getSources().length||task?'disabled':'');
  }
  function progress(){
    if(!el('checks')?.closest('dialog')?.open)return;
    el('run').innerHTML=runButtons(task?.progress);
    el('checks').innerHTML=checks();
  }
  async function test(list,query,automatic=false){
    checkBusy();
    const base=getSources();
    const job=task={progress:new Map(),done:0,total:list.length};
    const stop=()=>job.stop||base!==getSources();
    const results=new Map();
    progress();
    try{
      await runChecks(list,async s=>{
        const show=i=>{job.progress.set(s.id,i);progress();};
        let result;
        try{result=await probeSource(s,query||sampleFor(s),fetchPage,show,stop);}
        catch(err){if(stop())return;throw err;}
        if(stop())return;
        const h=recordCheck(health(s),result);
        settings.health[s.id]=h;results.set(s.id,h);
        job.done++;job.progress.delete(s.id);progress();
      },stop);
      if(base!==getSources())return;
      if(!stop()&&(automatic||list.length===base.length))settings.lastCheck=Date.now();
      let paused=0;
      const next=base.map(s=>{
        const h=results.get(s.id);
        if(!stop()&&settings.disable&&s.enabled&&h?.hard&&h.failures>=3){
          paused++;h.paused=true;
          return {...s,enabled:false,updatedAt:Date.now()};
        }
        return s;
      });
      if(paused)await save(next);
      await persist();
      if(!automatic||paused)toast((job.stop?'已停止，':'')+'已检测 '+job.done+' 个，可用 '+[...results.values()].filter(h=>h.ok).length+' 个'+(paused?'，已停用 '+paused+' 个':''));
    }finally{
      task=null;progress();refresh();
      if(el('feed')?.closest('dialog')?.open)subscriptions();
    }
  }
  function subscriptions(){
    showDialog('书源订阅',`<div class="subscription-list">
      <p class="help">仅添加可信的公开 HTTPS 规则。订阅会自动添加兼容项，只更新本订阅添加且未手动修改的书源。退订保留已导入书源。</p>
      ${settings.feeds.map(f=>`<section class="probe-row"><div class="row between">
        <strong>${e(f.name)}</strong><small>${f.auto?'每 '+f.interval+' 天更新':'已暂停'}</small></div>
        <small>${e(f.url)}</small><small>${f.last?date(f.last)+' · ':''}${e(f.message)}</small>
        <div class="row wrap">${[['update','立即更新'],['pause',f.auto?'暂停':'启用'],['remove','退订']].map(([key,label])=>
          btn('feed-'+key,label,null,'link-btn',`data-id="${f.id}" ${task?'disabled':''}`)).join('')}</div></section>`).join('')}
      <label for="source-feed">添加订阅</label><input type="url" id="source-feed" placeholder="https://…/书源.json">
      <div class="input-row"><input id="source-label" maxlength="60" placeholder="订阅名称（可选）">
      <select id="source-days" aria-label="更新频率"><option value="1">每天</option><option value="3">每 3 天</option><option value="7">每周</option></select></div>
      <p class="help">拾页启动或回到前台时检查到期订阅。订阅地址仅保存在本机，最多 10 个。</p></div>`,
      btn('feed-add','订阅并更新','sync','primary',task?'disabled':''));
  }
  async function update(feed,automatic=false){
    checkBusy();
    const base=getSources();
    task={feed};
    const form=el('feed');
    if(form)form.closest('dialog').querySelectorAll('[data-action^="feed-"]').forEach(b=>b.disabled=true);
    try{
      const response=await fetchPage(feed.url);
      if(response.url&&!response.url.startsWith('https:'))throw Error('订阅重定向到非 HTTPS 地址');
      if(base!==getSources())throw Error('列表已变化，请重新更新');
      const output=applySubscription(feed,response.html,base);
      if(output.next!==base)await save(output.next);
      Object.assign(feed,output.feed);
    }catch(error){
      feed.last=Date.now();feed.message='更新失败 · '+error.message.slice(0,140);
    }finally{task=null;}
    await persist();
    if(form&&form===el('feed')&&form.closest('dialog').open)subscriptions();
    progress();
    if(!automatic)toast(feed.message);
  }
  const find=el=>settings.feeds.find(f=>f.id===el.dataset.id);
  return {
    order,summary,get busy(){return !!task;},
    async load(){
      const data=await storage.get('sourcePreferences');
      if(data&&Array.isArray(data.feeds)&&data.health)settings={...settings,...data};
    },
    async tick(idle){
      if(task||!idle())return;
      for(const feed of settings.feeds){
        if(task||!idle())return;
        if(due(feed))await update(feed,true);
      }
      const active=getSources().filter(s=>s.enabled);
      if(!task&&idle()&&active.length&&settings.scheduled&&Date.now()-settings.lastCheck>=7*day)
        await test(active,'',true);
    },
    async revised(before,after){
      const old=new Map(before.map(s=>[s.id,s]));
      let dirty=false;
      for(const s of after){
        const prev=old.get(s.id);
        if(prev&&settings.health[s.id]&&((!prev.enabled&&s.enabled)||s.url!==prev.url||
            s.searchUrl!==prev.searchUrl||JSON.stringify(s.legado)!==JSON.stringify(prev.legado)||
            JSON.stringify(s.selectors)!==JSON.stringify(prev.selectors))){
          delete settings.health[s.id];dirty=true;
        }
      }
      for(const id of Object.keys(settings.health))if(!after.some(s=>s.id===id)){delete settings.health[id];dirty=true;}
      if(dirty)await persist();
    },
    actions:{
      'source-health':panel,'source-feeds':subscriptions,
      'source-run':()=>test(getSources(),el('query').value.trim()),
      'source-stop'(){if(task)task.stop=true;},
      'source-recheck':button=>test(getSources().filter(s=>s.id===button.dataset.id),el('query').value.trim()),
      async 'source-option'(input){settings[input.dataset.key]=input.checked;await persist();refresh();},
      async 'feed-add'(){
        checkBusy();
        const feed=makeSubscription(el('feed').value,el('label').value,Number(el('days').value));
        if(settings.feeds.length>=10)throw Error('最多 10 个订阅');
        if(settings.feeds.some(f=>f.url===feed.url))throw Error('已订阅此链接');
        settings.feeds.push(feed);
        await update(feed);
      },
      'feed-update':button=>update(find(button)),
      async 'feed-pause'(button){checkBusy();const feed=find(button);feed.auto=!feed.auto;await persist();subscriptions();},
      async 'feed-remove'(button){checkBusy();settings.feeds=settings.feeds.filter(f=>f.id!==button.dataset.id);await persist();subscriptions();}
    }
  };
}
