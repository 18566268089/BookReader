// Actual Chromium integration tests. Local files avoid restricted loopback sockets.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath,pathToFileURL} from 'node:url';
const exec=promisify(execFile);
const chrome=process.env.CHROME_PATH||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
await fs.access(chrome);
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'bookreader-ui-'));
const target=pathToFileURL(fileURLToPath(new URL('../tests/browser.html',import.meta.url))).href;
for(const [name,query,width] of [['desktop','',1280],['mobile','?reopen',390]]){
  const {stdout,stderr}=await exec(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--allow-file-access-from-files',`--user-data-dir=${profile}`,`--window-size=${width},900`,'--virtual-time-budget=30000','--dump-dom',`--screenshot=${path.join(profile,name+'.png')}`,target+query],{timeout:60000,maxBuffer:8*1024*1024,windowsHide:true});
  const marker=stdout.match(/<pre id="report"[^>]*>([\s\S]*?)<\/pre>/)?.[1];
  if(!marker||!marker.includes('ALL PASSED')){console.error(marker||stdout.slice(-4000)||stderr);process.exitCode=1;break;}
  console.log(name+': '+marker.replace(/&gt;/g,'>').replace(/&lt;/g,'<').replace(/&amp;/g,'&'));
}
console.log('Test screenshots: '+profile);
