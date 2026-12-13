import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {detectAndroidEnvironment,printAndroidEnvironment} from './android-environment.mjs';
import {childPath,commandLinePackage,downloadVerified,fetchTool} from './android-downloads.mjs';
import {configureBuildNetwork} from './build-network.mjs';
import {jdkSources,downloadFromSources} from './jdk-sources.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),tools=childPath(root,'.tools');
const exists=async file=>{try{await fs.access(file);return true;}catch{return false;}};
function run(command,args,env=process.env,verbatim=false){return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{cwd:root,env,stdio:'inherit',windowsHide:true,windowsVerbatimArguments:verbatim});
  child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(`${path.basename(command)} 执行未完成（退出码 ${code}）`)));
});}
function runBatch(file,args,env){
  if(/[&|<>^%"\r\n]/.test(file+args.join('')))throw new Error('工具路径包含 Windows 命令特殊字符，请将项目放到普通路径');
  return run(process.env.ComSpec||'cmd.exe',['/d','/s','/c',`""${file}" ${args.map(a=>'"'+a+'"').join(' ')}"`],env,true);
}
async function text(url){
  let response;try{response=await fetchTool(url,{signal:AbortSignal.timeout(30000)},{onRetry:(attempt,reason)=>console.log(`${new URL(url).hostname} 连接 ${reason}，重试 ${attempt} / 2…`)});}
  catch(error){throw new Error(`无法连接工具下载站点 ${new URL(url).hostname}`,{cause:error.cause||error});}
  if(!response.ok)throw new Error(`获取 ${new URL(url).hostname} 官方工具信息失败：HTTP ${response.status}`);
  return response.text();
}
async function expand(archive,destination){
  childPath(tools,path.relative(tools,archive));childPath(tools,path.relative(tools,destination));
  await fs.mkdir(destination,{recursive:true});
  const quote=value=>"'"+value.replace(/'/g,"''")+"'";
  await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(destination)} -Force`]);
}
async function getPackage(pkg,name){
  const zip=childPath(tools,'downloads',name+'.zip');console.log(`正在下载并校验 ${name}…`);
  await downloadVerified(pkg,zip,{onProgress:bytes=>console.log(`  已下载 ${(bytes/1024/1024).toFixed(1)} MB`)});
  console.log(name+' 校验通过');return zip;
}
async function main(){
  if(process.platform!=='win32'||process.arch!=='x64')throw new Error('此准备脚本面向 Windows x64；其他平台请配置 JDK / Android SDK 后使用构建脚本');
  console.log('准备项目内 Android 构建工具。不会修改系统环境变量，不安装模拟器。');
  const network=await configureBuildNetwork(root);
  let detected=await detectAndroidEnvironment({projectRoot:root});
  if(!detected.missing.length){printAndroidEnvironment(detected);if(process.argv.includes('--build'))await run(process.execPath,['scripts/build-apk.mjs'],network.env);return;}
  let javaHome=detected.javaHome;
  // SDK command-line tools use a project-local JDK 21 if only JDK 17 is present.
  if(!javaHome||(!detected.javaVersion.startsWith('21.')&&detected.missing.some(m=>m.includes('SDK')))){
    const {pkg,archive:zip}=await downloadFromSources(jdkSources(text),async(pkg,name)=>{console.log('JDK 来源：'+name);return getPackage(pkg,'jdk-21');},(name,reason)=>console.log(`${name} 不可用：${reason}\n正在尝试下一个官方来源…`));
    const unpacked=childPath(tools,'unpack','jdk-'+pkg.checksum.slice(0,12));await expand(zip,unpacked);
    const entries=await fs.readdir(unpacked,{withFileTypes:true});let source=null;
    for(const entry of entries)if(entry.isDirectory()){
      const dir=childPath(unpacked,entry.name);if(await exists(path.join(dir,'bin','javac.exe'))){source=dir;break;}
    }
    if(!source)throw new Error('JDK ZIP 中没有找到 javac.exe');
    javaHome=childPath(tools,'jdk-21');await fs.cp(source,javaHome,{recursive:true});
  }
  const sdkComplete=detected.androidSdk&&!detected.missing.some(m=>m.includes('SDK'));
  if(!sdkComplete){
    const sdk=childPath(tools,'android-sdk'),manager=childPath(sdk,'cmdline-tools','latest','bin','sdkmanager.bat');
    if(!await exists(manager)){
      const pkg=commandLinePackage(await text('https://dl.google.com/android/repository/repository2-1.xml'));
      console.log('\nGoogle Android SDK 许可如下，请阅读后决定是否继续：\n'+pkg.license+'\n');
      if(!process.stdin.isTTY)throw new Error('SDK 许可需要交互确认，请在电脑上双击 Setup-Android.cmd 运行');
      const input=createInterface({input:process.stdin,output:process.stdout});let answer;
      try{answer=await input.question('是否同意上述 SDK 许可并下载工具？输入 YES 继续，其余输入取消：');}finally{input.close();process.stdin.pause();}
      if(answer.trim()!=='YES')throw new Error('你未确认 SDK 许可，已取消 SDK 下载');
      const zip=await getPackage(pkg,'android-commandline-tools'),unpacked=childPath(tools,'unpack','sdk-'+pkg.checksum.slice(0,12));await expand(zip,unpacked);
      const source=childPath(unpacked,'cmdline-tools');if(!await exists(path.join(source,'bin','sdkmanager.bat')))throw new Error('SDK ZIP 中没有找到 sdkmanager.bat');
      await fs.mkdir(path.dirname(path.dirname(manager)),{recursive:true});await fs.cp(source,path.join(sdk,'cmdline-tools','latest'),{recursive:true});
    }
    const env={...network.env,JAVA_HOME:javaHome,ANDROID_HOME:sdk,ANDROID_SDK_ROOT:sdk,PATH:path.join(javaHome,'bin')+path.delimiter+process.env.PATH};
    console.log('\n请在 sdkmanager 中阅读并确认许可；脚本不会自动回答许可问题。');
    await runBatch(manager,[`--sdk_root=${sdk}`,...network.sdkArgs,'--licenses'],env);
    await runBatch(manager,[`--sdk_root=${sdk}`,...network.sdkArgs,'platforms;android-35','build-tools;35.0.0','platform-tools'],env);
  }
  detected=await detectAndroidEnvironment({projectRoot:root,env:{...process.env,JAVA_HOME:javaHome}});
  printAndroidEnvironment(detected);if(detected.missing.length)throw new Error('环境仍不完整，请检查上方的 SDK 下载或许可提示');
  if(process.argv.includes('--build'))await run(process.execPath,['scripts/build-apk.mjs'],{...network.env,JAVA_HOME:javaHome});
}
main().catch(error=>{
  console.error('\n环境准备未完成：'+error.message+(error.cause?.code?'（'+error.cause.code+'）':''));
  if(error.cause?.code||/HTTP|fetch|下载站点/.test(error.message))console.error('请检查此终端的网络或代理设置。');
  console.error('可重新执行 Setup-Android.cmd；已完成并校验通过的下载会继续使用。');process.exitCode=1;
});
