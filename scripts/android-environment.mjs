import fs from 'node:fs/promises';
import path from 'node:path';

const exists=async file=>{try{await fs.access(file);return true;}catch{return false;}};
async function directories(root){try{return (await fs.readdir(root,{withFileTypes:true})).filter(d=>d.isDirectory()).map(d=>path.join(root,d.name));}catch{return [];}}
function property(text,name){
  const line=text.split(/\r?\n/).find(line=>line.trimStart().startsWith(name+'='));
  return line?line.slice(line.indexOf('=')+1).trim().replace(/\\:/g,':').replace(/\\\\/g,'\\'):'';
}
export async function detectAndroidEnvironment({projectRoot,env=process.env,windows=process.platform==='win32',searchSystem=true}={}){
  let config={};
  try{config=JSON.parse((await fs.readFile(path.join(projectRoot,'android-build.local.json'),'utf8')).replace(/^\uFEFF/,''));}
  catch(error){if(error.code!=='ENOENT')throw new Error('android-build.local.json 格式有误：'+error.message);}
  const resolveHome=value=>typeof value==='string'&&value.trim()?path.resolve(projectRoot,value.trim().replace(/^"|"$/g,'')):null;
  let localProperties='',gradleProperties='';
  try{localProperties=await fs.readFile(path.join(projectRoot,'android','local.properties'),'utf8');}catch{}
  try{gradleProperties=await fs.readFile(path.join(projectRoot,'android','gradle.properties'),'utf8');}catch{}
  const javaHomes=[config.javaHome,env.JAVA_HOME,env.JDK_HOME,property(gradleProperties,'org.gradle.java.home'),path.join(projectRoot,'.tools','jdk-21'),path.join(projectRoot,'.tools','jdk-17')];
  const portable=await directories(path.join(projectRoot,'.tools'));
  for(const dir of portable.filter(dir=>/jdk|jbr|java|temurin/i.test(path.basename(dir))))javaHomes.push(dir,...await directories(dir));
  if(searchSystem){
    if(windows){
      for(const base of [env.ProgramFiles,'C:\\Program Files',env['ProgramFiles(x86)'],'C:\\Program Files (x86)',env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Programs')].filter(Boolean)){
        javaHomes.push(path.join(base,'Android','Android Studio','jbr'),path.join(base,'Android Studio','jbr'));
        for(const vendor of ['Java','Eclipse Adoptium','Microsoft','Semeru','Amazon Corretto'])javaHomes.push(...await directories(path.join(base,vendor)));
      }
      for(const dir of await directories(env.USERPROFILE?path.join(env.USERPROFILE,'.jdks'):path.join(projectRoot,'.jdks')))javaHomes.push(dir);
      // Non-default IDE locations on data drives, without scanning entire disks.
      for(const drive of ['D:\\','E:\\'])for(const dir of await directories(drive)){
        if(/^(?:android(?:[ -]?studio)?|jdk[^\\/]*|java[^\\/]*)$/i.test(path.basename(dir)))javaHomes.push(dir,path.join(dir,'jbr'),path.join(dir,'Android Studio','jbr'));
      }
    }else javaHomes.push(...await directories('/usr/lib/jvm'));
    for(const bin of (env.PATH||env.Path||'').split(windows?';':':').filter(Boolean)){
      const compiler=path.join(bin,windows?'javac.exe':'javac');
      if(await exists(compiler)){try{javaHomes.push(path.dirname(path.dirname(await fs.realpath(compiler))));}catch{}}
    }
  }
  let javaHome=null,javaVersion=null;const incompatibleJdks=[];
  for(const home of new Set(javaHomes.map(resolveHome).filter(Boolean))){
    if(!await exists(path.join(home,'bin',windows?'java.exe':'java'))||!await exists(path.join(home,'bin',windows?'javac.exe':'javac')))continue;
    let release='';try{release=await fs.readFile(path.join(home,'release'),'utf8');}catch{}
    const version=release.match(/^JAVA_VERSION="([^"\r\n]+)"/m)?.[1]||'';
    const major=Number(version.split('.')[0]);
    if(major===17||major===21){javaHome=home;javaVersion=version;break;}
    incompatibleJdks.push({home,version:version||'未知版本'});
  }
  const sdkHomes=[config.androidSdk,env.ANDROID_HOME,env.ANDROID_SDK_ROOT,property(localProperties,'sdk.dir'),path.join(projectRoot,'.tools','android-sdk')];
  if(searchSystem){
    if(env.LOCALAPPDATA)sdkHomes.push(path.join(env.LOCALAPPDATA,'Android','Sdk'));
    if(!windows&&env.HOME)sdkHomes.push(path.join(env.HOME,'Android','Sdk'));
  }
  let androidSdk=null;const missing=[];
  const candidates=[...new Set(sdkHomes.map(resolveHome).filter(Boolean))];
  const requirements=[['platforms/android-35/android.jar','Android SDK Platform 35'],[`build-tools/35.0.0/${windows?'aapt2.exe':'aapt2'}`,'Android SDK Build-Tools 35.0.0']];
  // Prefer a complete SDK if an old environment variable points to a partial one.
  for(const home of candidates){if((await Promise.all(requirements.map(([file])=>exists(path.join(home,file))))).every(Boolean)){androidSdk=home;break;}}
  if(!androidSdk)androidSdk=(await Promise.all(candidates.map(async home=>await exists(home)?home:null))).find(Boolean)||null;
  if(!javaHome)missing.push(incompatibleJdks.length?'检测到的 Java 版本不适用于当前构建配置，请安装或指定 JDK 17 / 21':'缺少 JDK 17 / 21（需要包含 java 和 javac）');
  for(const [file,label] of requirements)if(!androidSdk||!await exists(path.join(androidSdk,file)))missing.push('缺少 '+label);
  return {javaHome,javaVersion,androidSdk,incompatibleJdks,missing};
}

export function printAndroidEnvironment(result){
  console.log('JDK：'+(result.javaHome?`${result.javaHome}（${result.javaVersion}）`:'未找到兼容的 JDK 17 / 21'));
  console.log('Android SDK：'+(result.androidSdk||'未找到'));
  for(const item of result.incompatibleJdks)console.log(`已跳过 Java ${item.version}：${item.home}`);
  if(result.missing.length){
    console.log('\n需要准备以下构建工具：');for(const item of result.missing)console.log('  - '+item);
    console.log('\n可双击 Setup-Android.cmd 准备项目内工具并继续构建；SDK 许可需要你在终端确认。');
    console.log('也可安装 Android Studio（自带 JBR），在 SDK Manager 安装 SDK Platform 35、Build-Tools 35.0.0。');
    console.log('官方下载：https://developer.android.com/studio');
    console.log('非默认路径可写入项目的 android-build.local.json：{"javaHome":"D:/AndroidStudio/jbr","androidSdk":"D:/AndroidSdk"}');
  }else console.log('环境检查通过，可以运行 Build-APK.cmd。');
}

export async function writeAndroidSdkLocation(projectRoot,sdk){
  if(/[\r\n]/.test(sdk))throw new Error('Android SDK 路径不能包含换行符');
  const file=path.join(projectRoot,'android','local.properties');let text='';
  try{text=await fs.readFile(file,'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
  const value='sdk.dir='+sdk.replace(/\\/g,'/').replace(/:/g,'\\:');
  text=/^sdk\.dir\s*=.*$/m.test(text)?text.replace(/^sdk\.dir\s*=.*$/m,()=>value):text+(text&&!text.endsWith('\n')?'\n':'')+value+'\n';
  await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,text);
}
