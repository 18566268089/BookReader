import {app,BrowserWindow,dialog,session} from 'electron';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {origin,desktopProtocol} from './protocol.mjs';
import {githubRequest} from '../scripts/github.mjs';
import {version} from '../web/release.mjs';
import {startUpdate} from './update.mjs';

const web=fileURLToPath(new URL('../web/',import.meta.url));
const portablePath=process.env.PORTABLE_EXECUTABLE_FILE;
const kind=portablePath?'portable':'setup';
const probe=process.env.BOOKREADER_SMOKE_ID;
const testing=/^[0-9a-f-]{36}$/.test(probe||'');
const userData=testing?path.join(app.getPath('temp'),'shiye-test-'+probe):path.join(app.getPath('appData'),'BookReader');
app.setPath('userData',userData);
app.setAppUserModelId('com.bookreader.shiye');
let win,installing=false;

async function github(request){
  if(request.op==='latest')return {...await githubRequest(request),portable:true,windowsKind:kind};
  if(request.op!=='install')return githubRequest(request);
  if(installing)throw Error('正在更新，请稍候');
  installing=true;
  try{
    const result=await githubRequest({op:'latest'});
    if(result.status!==200||result.data?.tag_name!=='v'+request.version)throw Error('版本已变化，请重新检查更新');
    await startUpdate({release:result.data,kind,portablePath,userData,confirm:async next=>{
      const reply=await dialog.showMessageBox(win,{
        type:'info',title:'拾页更新',message:'已校验拾页 v'+next+'，现在退出并更新吗？',
        detail:portablePath?'更新后自动重新打开，书库保留在当前 Windows 用户下。':'即将打开安装向导，将保留当前书库。',
        buttons:['退出并更新','取消'],defaultId:0,cancelId:1
      });
      return reply.response===0;
    }});
    setTimeout(()=>app.quit(),500);
    return {ok:true};
  }catch(error){installing=false;throw error;}
}

async function smoke(){
  // Only run against an isolated, disposable profile. Never read the real library.
  const run=code=>win.webContents.executeJavaScript(code);
  for(let i=0;i<120;i++){
    if(await run("!!document.querySelector('.book-card')"))break;
    await wait(100);
  }
  const result=await run(`(async()=>{
    const data=await (await fetch('/api/status')).json();
    const response=await fetch('/api/github',{method:'POST',headers:{'Content-Type':'application/json','X-BookReader':'1'},body:'{"op":"probe"}'});
    const {storage}=await import('./storage.mjs');
    const previous=await storage.get('desktopSmoke');
    if(!previous){
      const old={id:'legacy',title:'迁移测试',author:'拾页',position:{chapter:1,ratio:0.4},bookmarks:[],
        notes:[{id:'mark',text:'旧笔记',quote:'旧正文',chapter:1,ratio:0}],chapters:[{title:'一',text:'正文'},{title:'二',text:'旧正文'}]};
      const backup={version:1,books:[old],settings:{fontSize:23},minutes:123,bookSources:[{name:'示例',id:'old',url:'https://reader.example/'}]};
      const input=document.querySelector('#backup-input'),transfer=new DataTransfer();
      transfer.items.add(new File([JSON.stringify(backup)],'migration.json',{type:'application/json'}));
      input.files=transfer.files;input.dispatchEvent(new Event('change'));
      for(let i=0;i<60&&!document.querySelector('[data-id="legacy"]');i++)await new Promise(r=>setTimeout(r,50));
    }
    const book=(await storage.all()).find(b=>b.id==='legacy');
    if(book?.position.chapter!==1||book.notes[0]?.text!=='旧笔记'||book.chapters[1]?.text!=='旧正文'||
      (await storage.get('settings')).fontSize!==23||(await storage.get('minutes'))!==123||
      (await storage.get('bookSources'))[0]?.id!=='old')throw Error('Migration failed');
    await storage.set('desktopSmoke',true);
    return {loaded:data.loadedBuild,shelf:!!document.querySelector('.book-card'),post:response.status,previous:!!previous,
      isolated:typeof require==='undefined'&&typeof process==='undefined',crypto:!!crypto.subtle};
  })()`);
  if(result.loaded!==version||!result.shelf||!result.isolated||!result.crypto||result.post!==400)throw Error(JSON.stringify(result));
  await fs.writeFile(path.join(userData,'smoke.json'),JSON.stringify({...result,kind,version}));
  app.quit();
}
async function launch(){
  await app.whenReady();
  const ses=session.defaultSession;
  ses.setPermissionRequestHandler((_wc,permission,callback)=>callback(permission==='fullscreen'));
  ses.setPermissionCheckHandler((_wc,permission)=>permission==='fullscreen');
  ses.protocol.handle('https',desktopProtocol(web,github));
  win=new BrowserWindow({
    width:1240,height:840,minWidth:860,minHeight:580,title:'拾页',show:false,
    backgroundColor:'#f9f8f4',autoHideMenuBar:true,
    webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,devTools:!app.isPackaged}
  });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(event,url)=>{if(url!==origin+'/')event.preventDefault();});
  if(!testing)win.once('ready-to-show',()=>win.show());
  await win.loadURL(origin+'/');
  if(testing)await smoke();
}
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',()=>{
    if(!win||win.isDestroyed())return;
    if(win.isMinimized())win.restore();
    win.show();win.focus();
  });
  app.on('window-all-closed',()=>app.quit());
  launch().catch(async error=>{
    if(testing)await fs.writeFile(path.join(userData,'smoke.json'),JSON.stringify({error:error.stack}));
    else dialog.showErrorBox('拾页启动失败',error.message);
    app.exit(1);
  });
}
