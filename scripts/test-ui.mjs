// Keep real time for IndexedDB, animation frames and asynchronous Web Crypto.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
const chrome=process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'google-chrome');
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'bookreader-ui-'));
const target=new URL('../tests/browser.html',import.meta.url).href;
async function run(name,query,width){
  const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--allow-file-access-from-files',
    '--user-data-dir='+profile,'--remote-debugging-pipe','about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
  const exit=once(child,'exit');let id=0,buffer='';
  const pending=new Map();
  child.stdio[4].setEncoding('utf8').on('data',chunk=>{
    buffer+=chunk;let i;
    while((i=buffer.indexOf('\0'))>=0){
      const msg=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);
      pending.get(msg.id)?.(msg);pending.delete(msg.id);
    }
  });
  function command(method,params={},sessionId){
    return new Promise((resolve,reject)=>{
      const n=++id,timer=setTimeout(()=>reject(Error('Chrome timeout '+method)),12000);
      pending.set(n,msg=>{clearTimeout(timer);msg.error?reject(Error(msg.error.message)):resolve(msg.result);});
      child.stdio[3].write(JSON.stringify({method,params,id:n,sessionId})+'\0');
    });
  }
  try{
    const {targetId}=await command('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await command('Target.attachToTarget',{targetId,flatten:true});
    const call=(method,params)=>command(method,params,sessionId);
    await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
    await call('Page.navigate',{url:target+query});
    let report='';
    for(let i=0;i<300;i++){
      await wait(150);
      const {result}=await call('Runtime.evaluate',{expression:"document.querySelector('#report')?.textContent||''",returnByValue:true});
      report=result.value;if(/ALL PASSED|FAILED:/.test(report))break;
    }
    const shot=await call('Page.captureScreenshot',{format:'png'});
    await fs.writeFile(path.join(profile,name+'.png'),Buffer.from(shot.data,'base64'));
    if(!report.includes('ALL PASSED'))throw Error(report||'Missing test report');
    console.log(name+': '+report);
  }finally{
    await command('Browser.close').catch(()=>child.kill());await exit;
  }
}
console.log('Test screenshots: '+profile);
await run('desktop','',1280);
await run('mobile','?reopen',390);
