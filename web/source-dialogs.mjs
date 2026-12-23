import {escapeHtml as e,decodeText,safeHttpUrl} from './core.mjs';
import {normalizeLegado,previewSources,mergeSources,sourceLimit} from './legado.mjs';
import {picks} from './source-picks.mjs';
import {btn,icon} from './ui.mjs';

export function sourceDialogs({getSources,save,showDialog,closeDialog,toast,fetchPage}){
  const field=id=>document.getElementById(id);
  const maxBytes=4*1024*1024;
  let rows=[],draft='';
  function open(value=''){
    draft=value;
    rows=[];
    showDialog('导入阅读书源',`<section class="source-import">
      <p>支持阅读 3.0 文字书源，可一次导入一个对象或一组 JSON 规则。</p>
      <input type="file" id="source-file" accept=".json,.txt,application/json,text/plain" hidden>
      ${btn('source-file','选择 JSON 或 TXT 文件','folder','secondary wide')}
      <label for="source-data">或粘贴书源 JSON、书源文件链接</label>
      <textarea id="source-data" spellcheck="false" autocapitalize="none" placeholder="粘贴 JSON 或 https://…">${e(value)}</textarea>
      <p class="help">只导入可信且有权使用的书源。预览链接会读取该文件，保存前不会修改列表。不会执行书源脚本。</p>
    </section>`,btn('source-preview','预览书源','search','primary'));
    const file=field('source-file'),data=field('source-data');
    file.onchange=async()=>{
      const selected=file.files[0];if(!selected)return;
      try{
        if(selected.size>maxBytes)throw Error('书源文件不能超过 4 MB');
        const text=decodeText(new Uint8Array(await selected.arrayBuffer()));
        if(data.isConnected)data.value=text;
      }catch(error){toast(error.message);}
      finally{file.value='';}
    };
  }
  const additions=()=>[...document.querySelectorAll('#source-preview input')].filter(n=>!rows[n.value].previous);
  function updateCount(){
    const add=additions(),toggle=document.querySelector('[data-action="source-select"]');
    toggle.hidden=!add.length||getSources().length>=sourceLimit;
    toggle.textContent=add.some(n=>n.checked)?'取消新增':'全选新增';
    const submit=field('source-confirm');
    const count=document.querySelectorAll('#source-preview input:checked').length;
    submit.disabled=!count;
    submit.textContent='导入所选（'+count+'）';
  }
  async function preview(el,recommended=false){
    const data=field('source-data');
    draft=recommended?JSON.stringify(picks):data.value.trim();
    if(!draft)throw Error('请选择文件，或粘贴 JSON 和链接');
    const original=el.innerHTML;
    el.disabled=true;el.textContent='正在解析…';
    try{
      const text=/^https?:\/\//i.test(draft)?(await fetchPage(safeHttpUrl(draft))).html:draft;
      if(!recommended&&(!data.isConnected||!data.closest('dialog').open))return;
      const sources=getSources();
      rows=previewSources(text,sources);
      let slots=sourceLimit-sources.length;
      const valid=rows.filter(r=>r.source).length,duplicates=rows.filter(r=>r.previous).length;
      showDialog(recommended?'推荐书源':'确认书源',`<div class="row between"><strong>新增 ${valid-duplicates} · 已有 ${duplicates} · 跳过 ${rows.length-valid}</strong>
        ${btn('source-select','全选新增',null,'link-btn')}</div>
        <p class="help">${recommended?'站内搜索建议输入完整书名。标有「索引」的书源仅搜索该站公开书单。请使用有权阅读的内容。':'按地址识别重复项。'}手动勾选重复项会更新规则，保留原来的排序和启用状态。最多保存 ${sourceLimit} 个书源。</p>
        <div id="source-preview">${rows.map(({source,name,previous,error,warning},i)=>`<label class="import-source">
          <span class="grow"><strong>${e(name)}</strong>
            ${recommended?`<small>${picks[i].indexSearch?'索引':'站内搜索'} · 可试搜「${e(picks[i].sample)}」</small>`:''}${source?`<small>${e(source.url)}</small>`:''}
            <small class="${error?'error-text':'muted'}">${e(error||(previous?'已存在 · 勾选更新':source.enabled?'新增 · 已启用':'新增 · 已停用'))}</small>
            ${warning?`<small>${e(warning)}</small>`:''}</span>
          ${source?`<input type="checkbox" value="${i}" ${!previous&&slots-- > 0?'checked':''}>`:icon('alert')}
        </label>`).join('')}</div>`,
        (recommended?btn('close-dialog','取消'):btn('source-back','返回'))+btn('source-confirm','导入所选',null,'primary','id="source-confirm"'));
      field('source-preview').onchange=updateCount;
      updateCount();
    }finally{el.disabled=false;el.innerHTML=original;}
  }
  function edit(source){
    const value={bookSourceName:source.name,bookSourceUrl:source.url,bookSourceType:0,enabled:source.enabled,...source.legado};
    showDialog('编辑阅读书源',`<label for="source-rule">阅读 3.0 · 已支持的规则</label>
      <textarea id="source-rule" spellcheck="false" autocapitalize="none">${e(JSON.stringify(value,null,2))}</textarea>
      <p class="help">修改后会校验规则。书源的启停请使用列表开关。</p>`,
      btn('source-save','保存书源','check','primary',`data-id="${e(source.id)}"`));
  }
  return {edit,actions:{
    'source-open':()=>open(),
    'source-file':()=>field('source-file').click(),
    'source-preview':preview,'source-picks':el=>preview(el,true),
    'source-back':()=>open(draft),
    'source-select'(){
      const inputs=additions();
      const select=!inputs.some(n=>n.checked);
      let slots=sourceLimit-getSources().length;
      for(const input of inputs)input.checked=select&&slots-- > 0;
      updateCount();
    },
    async 'source-confirm'(el){
      const selected=[...document.querySelectorAll('#source-preview input:checked')].map(n=>rows[n.value]);
      if(!selected.length||el.disabled)return;
      const next=mergeSources(getSources(),selected);
      el.disabled=true;
      try{
        await save(next);
        rows=[];draft='';
        if(el.isConnected)closeDialog();
        toast('已导入 '+selected.length+' 个书源');
      }finally{el.disabled=false;}
    },
    async 'source-save'(el){
      const sources=getSources(),old=sources.find(s=>s.id===el.dataset.id);
      if(!old)throw Error('书源已变化，请重新打开');
      let value;
      try{value=JSON.parse(field('source-rule').value);}catch{throw Error('请检查书源 JSON 格式');}
      const updated=normalizeLegado(value);
      if(sources.some(s=>s!==old&&s.url===updated.url))throw Error('已有同地址的书源');
      await save(sources.map(s=>s===old?{...updated,id:old.id,enabled:old.enabled,updatedAt:Date.now()}:s));
      closeDialog();toast('书源已保存');
    }
  }};
}
