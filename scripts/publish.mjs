import {createHash} from 'node:crypto';
import {releaseRepo,version,windowsExeName} from '../web/release.mjs';

export const tag='v'+version,apkName='BookReader-'+version+'.apk';
export const desktopName='BookReader-Windows-'+version+'.zip';
export const exeNames=['setup','portable'].map(kind=>windowsExeName(kind));
export const assetNames=[apkName,apkName+'.sha256',desktopName,desktopName+'.sig',...exeNames.flatMap(name=>[name,name+'.sig'])];
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function publish({apk,desktop,signature,executables,token,commit,fetcher=fetch}){
  if(!token||!/^([a-f0-9]{40})$/.test(commit))throw Error('缺少 GH_TOKEN 或有效的提交号');
  const api='https://api.github.com/repos/'+releaseRepo,uploads='https://uploads.github.com/repos/'+releaseRepo;
  async function request(url,method='GET',data,type='application/json'){
    const response=await fetcher(url,{method,redirect:'error',signal:AbortSignal.timeout(300000),
      headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','User-Agent':'BookReader-Release','Content-Type':type},
      body:data===undefined?undefined:Buffer.isBuffer(data)?data:JSON.stringify(data)});
    if(!response.ok)throw Error('GitHub Release 请求失败 HTTP '+response.status+'，请检查标签、权限和同名草稿');
    return response.json();
  }
  const current=await request(api);
  if(current.private!==false)throw Error('应用更新需要公开的发布仓库，请勿使用私有备份仓库');
  const source=await request(api+'/commits/'+commit);
  if(source.sha!==commit)throw Error('请先将当前提交推送到远端');
  const ref=await fetcher(api+'/git/ref/tags/'+tag,{redirect:'error',headers:{Authorization:'Bearer '+token,'User-Agent':'BookReader-Release'}});
  if(ref.ok){
    const tagged=await request(api+'/commits/'+tag);
    if(tagged.sha!==commit)throw Error('该版本标签已指向其他提交');
    const existing=await fetcher(api+'/releases/tags/'+tag,{redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{Authorization:'Bearer '+token,'User-Agent':'BookReader-Release'}});
    if(existing.ok){
      const release=await existing.json();
      const complete=assetNames.every(name=>
        release.assets?.some(asset=>asset.name===name&&asset.size>0&&/^sha256:[a-f0-9]{64}$/.test(asset.digest)));
      if(release.tag_name!==tag||release.draft||release.prerelease||!complete)
        throw Error('同名版本尚未正式发布或缺少附件，请检查已有版本');
      return release.html_url;
    }
    if(existing.status!==404)throw Error('查询现有版本失败 HTTP '+existing.status);
  }else if(ref.status!==404)throw Error('查询版本标签失败 HTTP '+ref.status);
  for(const name of exeNames)if(!executables?.[name]?.length||!executables[name+'.sig']?.length)throw Error('Windows EXE 或签名缺失');
  const draft=await request(api+'/releases','POST',{tag_name:tag,target_commitish:commit,name:'拾页 '+tag,
    draft:true,generate_release_notes:true});
  if(!draft.draft||!Number.isSafeInteger(draft.id))throw Error('未能创建发布草稿');
  for(const [name,bytes,type] of [
    [apkName,apk,'application/vnd.android.package-archive'],
    [apkName+'.sha256',Buffer.from(sha256(apk)+'  '+apkName+'\n'),'text/plain'],
    [desktopName,desktop,'application/zip'],
    [desktopName+'.sig',signature,'application/octet-stream'],
    ...exeNames.flatMap(name=>[name,name+'.sig'].map(key=>[key,executables[key],'application/octet-stream']))
  ]){
    const asset=await request(uploads+'/releases/'+draft.id+'/assets?name='+name,'POST',bytes,type);
    if(asset.size!==bytes.length||asset.digest!=='sha256:'+sha256(bytes))throw Error('远端附件校验失败，已保留草稿');
  }
  const release=await request(api+'/releases/'+draft.id,'PATCH',{draft:false,prerelease:false});
  if(release.draft||release.tag_name!==tag)throw Error('未确认正式发布状态');
  return release.html_url;
}
