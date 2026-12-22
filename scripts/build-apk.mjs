import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {detectAndroidEnvironment,printAndroidEnvironment,writeAndroidSdkLocation} from './android-environment.mjs';
import {configureBuildNetwork} from './build-network.mjs';
import {fetchTool,downloadVerified} from './android-downloads.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),windows=process.platform==='win32';
const exists=async p=>{try{await fs.access(p);return true;}catch{return false;}};
function run(command,args,env=process.env){return new Promise((resolve,reject)=>{const child=spawn(command,args,{cwd:root,env,stdio:'inherit',windowsHide:true});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(`${path.basename(command)} 退出码：${code}`)));});}
const psQuote=s=>"'"+s.replace(/'/g,"''")+"'";
async function main(){
  const network=await configureBuildNetwork(root);
  const environment=await detectAndroidEnvironment({projectRoot:root});printAndroidEnvironment(environment);
  if(environment.missing.length)throw new Error('构建环境不完整。请先准备上面列出的工具，再运行 Build-APK.cmd。');
  const javaHome=environment.javaHome,sdk=environment.androidSdk;
  await writeAndroidSdkLocation(root,sdk);
  await run(process.execPath,['scripts/sync-android.mjs']);
  const tools=path.join(root,'.tools'),version='8.11.1',gradleHome=path.join(tools,'gradle-'+version),gradle=path.join(gradleHome,'bin',windows?'gradle.bat':'gradle');
  if(!await exists(gradle)){
    await fs.mkdir(tools,{recursive:true});const archive=path.join(tools,`gradle-${version}-bin.zip`),url=`https://services.gradle.org/distributions/gradle-${version}-bin.zip`;
    console.log('正在下载 Gradle '+version+'…');
    const checksumResponse=await fetchTool(url+'.sha256',{signal:AbortSignal.timeout(30000)});if(!checksumResponse.ok)throw new Error('无法获取 Gradle 校验值');const expected=(await checksumResponse.text()).trim().split(/\s/)[0];
    if(!/^[a-f\d]{64}$/i.test(expected))throw new Error('Gradle SHA256 校验值格式无效');
    await downloadVerified({url,checksum:expected,algorithm:'sha256'},archive);
    if(windows)await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Expand-Archive -LiteralPath ${psQuote(archive)} -DestinationPath ${psQuote(tools)} -Force`]);
    else await run('unzip',['-o',archive,'-d',tools]);
  }
  const release=process.argv.includes('--release'),task=release?'assembleRelease':'assembleDebug';
  const env={...network.env,JAVA_HOME:javaHome,ANDROID_HOME:sdk,ANDROID_SDK_ROOT:sdk,PATH:path.join(javaHome,'bin')+path.delimiter+process.env.PATH};
  if(windows){
    // cmd is used only to run Gradle's vendor .bat. All command arguments are fixed local paths.
    if(/[&|<>^%"\r\n]/.test(gradle+root))throw new Error('项目路径含 Windows 命令特殊字符，请将项目移动到普通路径后构建');
    await new Promise((resolve,reject)=>{const child=spawn(process.env.ComSpec||'cmd.exe',['/d','/s','/c',`""${gradle}" -p "${path.join(root,'android')}" ${task} --console=plain"`],{cwd:root,env,stdio:'inherit',windowsHide:true,windowsVerbatimArguments:true});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('Gradle 构建失败，退出码：'+code)));});
  }else await run(gradle,['-p',path.join(root,'android'),task,'--console=plain'],env);
  const signed=release&&!!process.env.BOOKREADER_KEYSTORE;
  const source=path.join(root,'android','app','build','outputs','apk',release?'release':'debug',signed?'app-release.apk':release?'app-release-unsigned.apk':'app-debug.apk');
  const out=path.join(root,'dist',signed&&process.argv.includes('--verify')?'BookReader-rehearsal.apk':signed?'BookReader-release.apk':release?'BookReader-release-unsigned.apk':'BookReader-debug.apk');await fs.mkdir(path.dirname(out),{recursive:true});await fs.copyFile(source,out);
  console.log('APK 已生成：'+out);if(release&&!signed)console.log('Release 包需要使用自己的 keystore 签名后才能安装。');
}
main().catch(error=>{console.error('APK 构建未完成：'+error.message);process.exitCode=1;});
