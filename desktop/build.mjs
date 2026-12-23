import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {runtimeFiles} from '../scripts/backend-status.mjs';
import {version,windowsExeName} from '../web/release.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
process.chdir(root);
if(process.platform!=='win32')throw Error('请在 Windows x64 上构建 EXE，或使用 GitHub Actions');
const electronVersion='45.8.2';
const archive='electron-v'+electronVersion+'-win32-x64.zip';
const zip=path.resolve('.tools',archive);
const expected='995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3';
const checksum=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
fs.mkdirSync('.tools',{recursive:true});
if(!fs.existsSync(zip)||checksum(zip)!==expected){
  execFileSync('curl.exe',['-fsSL','--proto','=https','--retry','3','--max-time','600','-o',zip,
    'https://github.com/electron/electron/releases/download/v'+electronVersion+'/'+archive],{windowsHide:true,stdio:'inherit'});
}
if(checksum(zip)!==expected)throw Error('Electron SHA-256 不匹配');
if(!fs.existsSync('desktop/node_modules/electron-builder/package.json')){
  if(!process.env.npm_execpath)throw Error('请先执行 npm ci --prefix desktop --ignore-scripts');
  execFileSync(process.execPath,[process.env.npm_execpath,'ci','--prefix','desktop','--ignore-scripts','--no-audit','--no-fund'],{windowsHide:true,stdio:'inherit'});
}
const {build,Platform,Arch}=await import('electron-builder');
const {Resvg}=await import('@resvg/resvg-js');
const stage=fs.mkdtempSync(path.resolve('.tools','desktop-'));
const output=path.resolve('dist','windows');
const copy=name=>{
  fs.mkdirSync(path.join(stage,path.dirname(name)),{recursive:true});
  fs.copyFileSync(name,path.join(stage,name));
};
for(const name of new Set([...runtimeFiles,'desktop/main.mjs','desktop/update.mjs','desktop/protocol.mjs','desktop/release-public.pub']))copy(name);
for(const name of fs.readdirSync('web'))if(/^[\w-]+\.(mjs|html|css|svg)$/.test(name))copy('web/'+name);
fs.writeFileSync(path.join(stage,'package.json'),JSON.stringify({
  name:'bookreader',productName:'拾页',version,description:'拾页 · 中文电子阅读器',author:'BookReader',
  type:'module',main:'desktop/main.mjs'
}));
const icon=path.join(stage,'icon.png');
fs.writeFileSync(icon,new Resvg(fs.readFileSync('web/icon.svg'),{fitTo:{mode:'width',value:512}}).render().asPng());
process.env.CSC_IDENTITY_AUTO_DISCOVERY='false';
await build({
  projectDir:stage,targets:Platform.WINDOWS.createTarget(['nsis','portable'],Arch.x64),publish:'never',
  config:{
    appId:'com.bookreader.shiye',productName:'拾页',electronVersion,electronDist:zip,
    directories:{output},asar:true,npmRebuild:false,compression:'normal',
    win:{icon,executableName:'BookReader',target:['nsis','portable'],publish:null},
    nsis:{artifactName:windowsExeName('setup'),oneClick:false,allowElevation:false,perMachine:false,
      allowToChangeInstallationDirectory:true,deleteAppDataOnUninstall:false,shortcutName:'拾页',installerLanguages:['zh_CN','en_US']},
    portable:{artifactName:windowsExeName('portable'),requestExecutionLevel:'user',unpackDirName:false}
  }
});
const manifest={version,files:{}};
for(const kind of ['setup','portable']){
  const name=windowsExeName(kind),file=path.join(output,name);
  manifest.files[name]=checksum(file);
  console.log(name,manifest.files[name]);
}
fs.writeFileSync(path.join(output,'windows-build.json'),JSON.stringify(manifest));
