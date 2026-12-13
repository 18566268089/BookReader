import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const project=fileURLToPath(new URL('../',import.meta.url));
const sourceRoot=path.join(project,'.tools');
// LOCALAPPDATA can be redirected into an app sandbox; use the real user profile.
const destination=path.join(process.env.USERPROFILE||'C:\\Users\\MSI','AppData','Local','AndroidTools');
const tools=[['jdk-21','jdk-21'],['android-sdk','android-sdk']].map(([from,to])=>({source:path.join(sourceRoot,from),target:path.join(destination,to)}));
async function exists(file){try{await fs.access(file);return true;}catch{return false;}}
function inside(parent,child){const relative=path.relative(path.resolve(parent),path.resolve(child));return relative!==''&&!relative.startsWith('..')&&!path.isAbsolute(relative);}
async function digest(file){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}
async function manifest(root,prefix=''){
  const result=[];
  for(const entry of await fs.readdir(path.join(root,prefix),{withFileTypes:true})){
    const name=path.join(prefix,entry.name);
    if(entry.isSymbolicLink())throw new Error('工具目录内存在链接，停止自动迁移：'+name);
    if(entry.isDirectory())result.push(...await manifest(root,name));
    else if(entry.isFile())result.push([name,await digest(path.join(root,name))]);
  }
  return result.sort((a,b)=>a[0].localeCompare(b[0]));
}
async function migrate(tool){
  if(!inside(sourceRoot,tool.source)||!inside(destination,tool.target))throw new Error('迁移目录检查失败');
  if(await exists(tool.source)){
    const sourceInfo=await fs.lstat(tool.source);
    if(sourceInfo.isSymbolicLink()){
      if(path.resolve(await fs.realpath(tool.source)).toLowerCase()!==path.resolve(tool.target).toLowerCase())throw new Error('旧工具目录指向其他位置：'+tool.source);
      console.log('已迁移：'+tool.target);return;
    }
  }else throw new Error('未找到旧工具：'+tool.source);
  console.log('正在复制并校验：'+path.basename(tool.source));
  await fs.cp(tool.source,tool.target,{recursive:true,force:true,errorOnExist:false});
  const [before,after]=await Promise.all([manifest(tool.source),manifest(tool.target)]);
  if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('文件校验不一致，原目录保持不变：'+tool.source);
  const backup=tool.source+'.migration-backup';
  if(await exists(backup))throw new Error('存在上次迁移备份，请先检查：'+backup);
  // Rename before installing a compatibility junction, so other projects keep working.
  try{await fs.rename(tool.source,backup);}catch(error){throw new Error('无法移动旧工具目录，可能仍有构建任务占用。请关闭相关 Java / Gradle 构建后重试。原目录未删除。'+error.message);}
  try{await fs.symlink(tool.target,tool.source,'junction');}
  catch(error){await fs.rename(backup,tool.source);throw error;}
  if(!inside(sourceRoot,backup)||path.basename(backup)!==path.basename(tool.source)+'.migration-backup')throw new Error('备份清理目录检查失败');
  if(path.resolve(await fs.realpath(tool.source)).toLowerCase()!==path.resolve(tool.target).toLowerCase())throw new Error('旧路径兼容链接校验失败，保留备份');
  try{await fs.rm(backup,{recursive:true,force:true});}catch{console.log('部分旧文件仍被占用，已保留备份：'+backup);}
  console.log('已迁移，原路径通过目录链接继续可用：'+tool.source);
}
function setUserEnvironment(javaHome,sdkHome){
  const script=`
$ErrorActionPreference='Stop'
$javaHome=$env:BOOKREADER_MIGRATION_JAVA
$sdkHome=$env:BOOKREADER_MIGRATION_SDK
$oldJava=$env:BOOKREADER_MIGRATION_OLD_JAVA
$oldSdk=$env:BOOKREADER_MIGRATION_OLD_SDK
$newPaths=@((Join-Path $javaHome 'bin'),(Join-Path $sdkHome 'platform-tools'),(Join-Path $sdkHome 'cmdline-tools\\latest\\bin'),(Join-Path $sdkHome 'build-tools\\35.0.0'))
$oldPaths=@((Join-Path $oldJava 'bin'),(Join-Path $oldSdk 'platform-tools'),(Join-Path $oldSdk 'cmdline-tools\\latest\\bin'),(Join-Path $oldSdk 'build-tools\\35.0.0'))
$existing=[Environment]::GetEnvironmentVariable('Path','User')
$seen=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
$entries=New-Object 'System.Collections.Generic.List[string]'
foreach($item in ($newPaths+@($existing -split ';'))){
  $entry=$item.Trim().TrimEnd('\\')
  if($entry -and $oldPaths -notcontains $entry -and $seen.Add($entry)){$entries.Add($entry)}
}
[Environment]::SetEnvironmentVariable('JAVA_HOME',$javaHome,'User')
[Environment]::SetEnvironmentVariable('ANDROID_HOME',$sdkHome,'User')
[Environment]::SetEnvironmentVariable('ANDROID_SDK_ROOT',$sdkHome,'User')
[Environment]::SetEnvironmentVariable('Path',($entries -join ';'),'User')
try{
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class ReaderEnvironmentNotification {
 [DllImport("user32.dll",CharSet=CharSet.Auto,SetLastError=true)]
 public static extern IntPtr SendMessageTimeout(IntPtr window,uint message,UIntPtr param,string value,uint flags,uint timeout,out UIntPtr result);
}
'@
$result=[UIntPtr]::Zero
[void][ReaderEnvironmentNotification]::SendMessageTimeout([IntPtr]0xffff,0x1a,[UIntPtr]::Zero,'Environment',2,2000,[ref]$result)
}catch{Write-Host 'Environment saved. Restart the application to load it.'}
`;
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{stdio:'inherit',env:{...process.env,
    BOOKREADER_MIGRATION_JAVA:javaHome,BOOKREADER_MIGRATION_SDK:sdkHome,
    BOOKREADER_MIGRATION_OLD_JAVA:tools[0].source,BOOKREADER_MIGRATION_OLD_SDK:tools[1].source}});
  if(result.error||result.status!==0)throw new Error('保存用户环境变量失败：'+(result.error?.message||result.status));
}
async function main(){
  if(process.platform!=='win32')throw new Error('此迁移脚本仅适用于 Windows');
  if(path.parse(destination).root.toLowerCase()!=='c:\\')throw new Error('目标必须位于 C 盘：'+destination);
  const javaHome=tools[0].target,sdkHome=tools[1].target;
  const requirements=[[tools[0].source,'bin/java.exe'],[tools[0].source,'bin/javac.exe'],[tools[1].source,'platforms/android-35/android.jar'],[tools[1].source,'build-tools/35.0.0/aapt2.exe'],[tools[1].source,'cmdline-tools/latest/bin/sdkmanager.bat']];
  for(const [root,file] of requirements)if(!await exists(path.join(root,file)))throw new Error('工具缺失：'+path.join(root,file));
  console.log('JDK 目标：'+javaHome+'\nAndroid SDK 目标：'+sdkHome);
  if(process.argv.includes('--check')){console.log('路径和源工具检查通过。检查模式未移动文件、未修改环境变量。');return;}
  await fs.mkdir(destination,{recursive:true});
  const marker=path.join(destination,'.bookreader-migration.json');
  if(!await exists(marker)){
    if((await fs.readdir(destination)).length)throw new Error('目标目录已有其他文件，停止以避免覆盖：'+destination);
    await fs.writeFile(marker,JSON.stringify({project,createdAt:new Date().toISOString()},null,2));
  }else if(JSON.parse(await fs.readFile(marker,'utf8')).project!==project)throw new Error('目标目录属于其他项目，停止以避免覆盖');
  for(const tool of tools)await migrate(tool);
  for(const exe of ['java','javac']){
    const result=spawnSync(path.join(javaHome,'bin',exe+'.exe'),['-version'],{stdio:'inherit'});
    if(result.error||result.status!==0)throw new Error('迁移后的 '+exe+' 无法运行');
  }
  setUserEnvironment(javaHome,sdkHome);
  const configFile=path.join(project,'android-build.local.json');
  const config=await exists(configFile)?JSON.parse((await fs.readFile(configFile,'utf8')).replace(/^\uFEFF/,'')):{};
  await fs.writeFile(configFile,JSON.stringify({...config,javaHome,androidSdk:sdkHome},null,2)+'\n');
  const propertiesFile=path.join(project,'android','local.properties');
  const previous=await exists(propertiesFile)?await fs.readFile(propertiesFile,'utf8'):'';
  await fs.writeFile(propertiesFile,previous.replace(/^sdk\.dir=.*(?:\r?\n|$)/m,'').trimEnd()+'\nsdk.dir='+sdkHome.replaceAll('\\','/').replace(':','\\:')+'\n');
  console.log('\n迁移完成。已配置当前用户 JAVA_HOME、ANDROID_HOME、ANDROID_SDK_ROOT 和 PATH。');
  console.log('请彻底退出并重新打开 Codex / 终端，其他会话才能读取新环境变量。');
  console.log('原项目路径已保留兼容链接，其他项目无需立即修改已有工具路径。');
}
main().catch(error=>{console.error('\n迁移未完成：'+error.message);process.exitCode=1;});
