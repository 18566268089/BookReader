import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const stable=/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const codePattern=/\bversionCode\s+(\d+)/;
function androidCode(text){
  const n=Number(codePattern.exec(text)?.[1]);
  if(!Number.isSafeInteger(n)||n<=0||n>2100000000)throw Error('无效的 Android versionCode');
  return n;
}
export function prepareRelease(root){
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true}).trim();
  const files=['package.json','web/release.mjs','android/app/build.gradle'];
  const [pkg,web,gradle]=files.map(name=>fs.readFileSync(path.join(root,name),'utf8'));
  const version=JSON.parse(pkg).version,code=androidCode(gradle);
  if(!stable.test('v'+version)||!pkg.includes('"version": "'+version+'"')||
    !web.includes("version='"+version+"'")||!gradle.includes("versionName '"+version+"'"))
    throw Error('请先统一 package.json、web/release.mjs 和 build.gradle 中的三段版本号');

  const latest=git('tag','--list','v*','--sort=-version:refname').split('\n').find(tag=>stable.test(tag));
  if(!latest)throw Error('找不到正式版基线，请先运行 git fetch origin --tags');
  const previous=latest.slice(1),previousCode=androidCode(git('show',latest+':'+files[2]));
  const equalHead=git('rev-parse',latest+'^{commit}')===git('rev-parse','HEAD');
  if(equalHead&&!git('status','--porcelain'))return {version,code,changed:false};
  const old=previous.split('.').map(Number),parts=version.split('.').map(Number);
  const diff=parts.map((x,i)=>x-old[i]).find(x=>x!==0)??0;
  if(diff<0||code<previousCode)throw Error('版本落后于 '+latest+'，请先同步 main 和标签');
  if(diff===0)parts[2]++;
  const next=parts.join('.'),nextCode=Math.max(previousCode+1,code);
  if(nextCode>2100000000||!parts.every(Number.isSafeInteger))throw Error('版本号超出允许范围');
  const updated=[
    pkg.replace('"version": "'+version+'"','"version": "'+next+'"'),
    web.replace("version='"+version+"'","version='"+next+"'"),
    gradle.replace("versionName '"+version+"'","versionName '"+next+"'").replace(codePattern,'versionCode '+nextCode)
  ];
  const changed=next!==version||nextCode!==code;
  if(changed)files.forEach((name,i)=>fs.writeFileSync(path.join(root,name),updated[i]));
  return {version:next,code:nextCode,changed};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=prepareRelease(fileURLToPath(new URL('../',import.meta.url)));
  console.log('BookReader v'+result.version+' · versionCode '+result.code+(result.changed?' · 版本已更新':' · 保持版本'));
}
