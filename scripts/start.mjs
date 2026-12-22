import {readFileSync,existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url)),pointer=path.join(root,'.updates','current');
let dir=root;
if(existsSync(pointer)&&existsSync(path.join(root,'release-public.der'))){
  const active=readFileSync(pointer,'utf8').trim();
  if(!/^\d+\.\d+\.\d+-[a-zA-Z0-9]{6}$/.test(active))throw Error('更新指针无效');
  dir=path.join(root,'.updates',active);
}
const child=spawn(process.execPath,['scripts/server.mjs','--open'],{stdio:'inherit',cwd:dir,windowsHide:true,
  env:{...process.env,BOOKREADER_INSTALL_ROOT:root}});
child.on('exit',code=>{process.exitCode=code??1;});
