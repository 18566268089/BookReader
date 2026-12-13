import fs from 'node:fs/promises';
import {spawn} from 'node:child_process';

export function launchOptions({port,mobile=false}) {
  const url=`http://127.0.0.1:${port}${mobile?'/mobile-preview.html':''}`;
  return {url,args:[`--app=${url}`,...(mobile?['--window-size=560,1040']:[])]};
}

export async function openReader(options) {
  const {url,args}=launchOptions(options);
  if(process.platform==='win32'){
    const browsers=[
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    ];
    for(const browser of browsers){
      try{await fs.access(browser);}catch{continue;}
      const opened=await new Promise(resolve=>{
        const child=spawn(browser,args,{detached:true,stdio:'ignore',windowsHide:true});
        child.once('error',()=>resolve(false));
        child.once('spawn',()=>{child.unref();resolve(true);});
      });
      if(opened)return;
    }
  }
  console.log(`请在浏览器打开：${url}`);
}

