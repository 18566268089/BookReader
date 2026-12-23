import {createPublicKey} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {detectAndroidEnvironment} from './android-environment.mjs';
import {zipStore} from '../web/epub.mjs';
import {runtimeFiles} from './backend-status.mjs';
import {verifyBundle} from './windows-update.mjs';
import {apkName,desktopName,exeNames,tag,publish,sha256} from './publish.mjs';
import {version,releaseRepo} from '../web/release.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));process.chdir(root);
const env={...process.env},token=env.GH_TOKEN||env.GITHUB_TOKEN;
delete env.GH_TOKEN;delete env.GITHUB_TOKEN;
const run=(file,args,stream=false)=>execFileSync(file,args,{env,windowsHide:true,encoding:'utf8',stdio:stream?'inherit':'pipe'});
const git=(...args)=>run('git',args).trim();
async function main(){
  const upload=process.argv.includes('--publish'),verify=process.argv.includes('--verify');
  if(verify&&upload)throw Error('演练签名不允许上传');
  if(process.argv.slice(2).some(x=>x!=='--publish'&&x!=='--verify'))throw Error('不支持的发布参数');
  for(const key of ['KEYSTORE','KEY_ALIAS','STORE_PASSWORD','KEY_PASSWORD'])
    if(!env['BOOKREADER_'+key])throw Error('缺少 BOOKREADER_'+key+'，请参阅 docs/release.md 配置正式签名');
  if(!path.isAbsolute(env.BOOKREADER_KEYSTORE)||!fs.existsSync(env.BOOKREADER_KEYSTORE))throw Error('请提供签名文件的绝对路径');
  const pkg=JSON.parse(fs.readFileSync('package.json')),gradle=fs.readFileSync('android/app/build.gradle','utf8');
  if(pkg.version!==version||!gradle.includes("versionName '"+version+"'"))throw Error('应用版本不一致');
  if(env.GITHUB_REF_TYPE==='tag'&&env.GITHUB_REF_NAME!==tag)throw Error('标签与应用版本不符');
  let commit;
  if(upload){
    if(!token)throw Error('请提供仅用于发布的 GH_TOKEN');
    if(env.GITHUB_REPOSITORY&&env.GITHUB_REPOSITORY!==releaseRepo)throw Error('发布仓库与客户端配置不匹配');
    if(git('status','--porcelain'))throw Error('请先检查并提交待发布修改');
    commit=git('rev-parse','HEAD');
  }
  run(process.execPath,['--test','tests/*.test.mjs'],true);
  if(process.platform==='win32'){
    const buildEnv={...env};
    for(const key of Object.keys(buildEnv))if(key.startsWith('BOOKREADER_')||key.startsWith('KEYSTORE_'))delete buildEnv[key];
    for(const script of ['desktop/build.mjs','desktop/smoke.mjs'])
      execFileSync(process.execPath,[script],{env:buildEnv,windowsHide:true,stdio:'inherit'});
  }
  run(process.execPath,['scripts/build-apk.mjs','--release',...(verify?['--verify']:[])],true);
  const {javaHome,androidSdk}=await detectAndroidEnvironment({projectRoot:root});
  const tools=path.join(androidSdk,'build-tools','35.0.0'),apk=verify?'dist/BookReader-rehearsal.apk':'dist/BookReader-release.apk';
  const sign=run(path.join(javaHome,'bin','java'),['-jar',path.join(tools,'lib','apksigner.jar'),'verify','--print-certs',apk]);
  if(/CN=Android Debug/i.test(sign))throw Error('禁止使用调试证书发布');
  const releaseCert='5f6c289e2dbffdf96fed5f6cbc84a4ae021bb9f58d50ea6e2572ead2eca7547f';
  if(upload&&sign.match(/Signer #1 certificate SHA-256 digest:\s*([a-f0-9]{64})/i)?.[1].toLowerCase()!==releaseCert)
    throw Error('签名证书与 BookReader 正式版不一致，已阻止发布');
  const info=run(path.join(tools,'aapt2'),['dump','badging',apk]);
  if(!info.includes("package: name='com.bookreader.shiye'")||!info.includes("versionName='"+version+"'")||info.includes('application-debuggable'))
    throw Error('APK 包名、版本或调试状态异常');
  const signDesktop=args=>execFileSync(path.join(javaHome,'bin','java'),['scripts/SignDesktop.java',...args],{env,windowsHide:true});
  const der=signDesktop([]);
  const official=createPublicKey(fs.readFileSync('desktop/release-public.pub')).export({type:'spki',format:'der'});
  if(!verify&&!der.equals(official))throw Error('Windows 更新公钥与正式发布密钥不一致');
  const windowsRoot='dist/windows/';
  const manifest=JSON.parse(fs.readFileSync(windowsRoot+'windows-build.json','utf8'));
  if(manifest.version!==version)throw Error('Windows EXE 版本不一致');
  const executables={};
  for(const name of exeNames){
    const file=windowsRoot+name,bytes=fs.readFileSync(file);
    if(bytes.toString('ascii',0,2)!=='MZ'||bytes.length<1024*1024||manifest.files[name]!==sha256(bytes))
      throw Error('Windows 构建附件校验失败 '+name);
    const sig=signDesktop([file]);
    verifyBundle(bytes,sig,der);
    fs.writeFileSync(file+'.sig',sig);
    executables[name]=bytes;executables[name+'.sig']=sig;
    console.log('Windows EXE 已核验签名 '+name);
  }
  const files=new Set(['Start-BookReader.cmd','scripts/start.mjs',...runtimeFiles,
    ...fs.readdirSync('web').filter(name=>/^[\w-]+\.(mjs|html|css|svg)$/.test(name)).map(name=>'web/'+name)]);
  const desktop=Buffer.from(zipStore([['release-public.der',der],...Array.from(files,name=>[name,fs.readFileSync(name)])]));
  const dest='dist/'+(verify?'BookReader-rehearsal.zip':desktopName);
  fs.writeFileSync(dest,desktop);
  const signature=signDesktop([dest]);
  verifyBundle(desktop,signature,der);
  fs.writeFileSync(dest+'.sig',signature);
  console.log('已生成 Windows 便携包及签名 '+dest);
  if(verify){console.log('签名演练成功，未创建正式发布附件');return;}
  const content=fs.readFileSync(apk);
  fs.writeFileSync('dist/'+apkName,content);
  fs.writeFileSync('dist/'+apkName+'.sha256',sha256(content)+'  '+apkName+'\n');
  console.log('已生成签名发布包 dist/'+apkName);
  if(upload)console.log('发布完成',await publish({apk:content,desktop,signature,executables,token,commit}));
}
main().catch(err=>{console.error('发布中止：'+err.message);process.exitCode=1;});
