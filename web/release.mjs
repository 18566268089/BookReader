export const version='0.3.10',releaseRepo='18566268089/BookReader';
export const windowsExeName=(kind,v=version)=>{
  if(!['setup','portable'].includes(kind))throw Error('未知 Windows 版本');
  return 'BookReader-'+(kind==='setup'?'Setup':'Portable')+'-'+v+'.exe';
};
export function releaseInfo(release,current=version,desktop=false){
  if(release.draft||release.prerelease||!/^v\d+\.\d+\.\d+$/.test(release.tag_name))return null;
  const next=release.tag_name.slice(1);
  const installed=current.split('.').map(Number);
  const diff=next.split('.').map((x,i)=>Number(x)-installed[i]).find(x=>x!==0);
  if(!(diff>0))return null;
  const exe=desktop==='setup'||desktop==='portable';
  const name=exe?windowsExeName(desktop,next):desktop?'BookReader-Windows-'+next+'.zip':'BookReader-'+next+'.apk';
  const asset=release.assets?.find(a=>a.name===name);
  if(desktop&&!release.assets?.some(a=>a.name===name+'.sig'))throw Error('Windows 更新缺少签名附件');
  if(!asset||!/^sha256:[a-f0-9]{64}$/.test(asset.digest)||!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>(exe?384:128)*1024*1024)
    throw Error('新版缺少可校验的安装包，请检查发布附件');
  return {version:next,sha256:asset.digest.slice(7),size:asset.size,
    url:'https://github.com/'+releaseRepo+'/releases/download/v'+next+'/'+asset.name};
}
