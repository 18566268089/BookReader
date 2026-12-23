import {releaseRepo,releaseInfo} from './release.mjs';
export async function bridge(op,args={}){
  if(window.BookReaderNative){
    if(!window.BookReaderNative.github)throw Error('请更新拾页安装包');
    const {nativeCall}=await import('./platform.mjs');
    return nativeCall('github',[op,JSON.stringify(args)],op==='install'?600000:120000);
  }
  const response=await fetch('/api/github',{method:'POST',headers:{'Content-Type':'application/json','X-BookReader':'1'},
    body:JSON.stringify({op,...args}),signal:AbortSignal.timeout(op==='install'?600000:100000)});
  if(response.status===404)throw Error('请重启 Windows 阅读器服务');
  const result=await response.json();
  if(result.error)throw Error(result.error);
  return result;
}
export const checkRelease=async()=>{
  const {status,data,portable,windowsKind}=await bridge('latest');
  if(status===404)throw Error('尚无可访问的正式发布版本');
  if(status!==200)throw Error('检查更新失败，HTTP '+status);
  const info=releaseInfo(data,undefined,windowsKind||!window.BookReaderNative);
  return info&&{...info,portable,windowsKind};
};
function failure({status,data}){
  const conflict=status===409||status===422&&/sha|already exists/i.test(data?.message||'');
  const message=conflict?'云端已变更，请重试':({401:'令牌无效或已过期',403:'访问被拒绝，请检查令牌权限或请求限额',
    404:'请检查仓库名称、分支和令牌授权',422:'GitHub 拒绝写入，请检查分支保护及文件格式',429:'请求过于频繁，请稍后重试'})[status]||'GitHub 请求失败，HTTP '+status;
  throw Object.assign(Error(message),{conflict});
}
export async function openRepository({repo,token},request=bridge){
  if(!/^[\w-]+\/[\w.-]+$/.test(repo)||repo.toLowerCase()===releaseRepo.toLowerCase()||!token)throw Error('请填写独立的私有备份仓库（用户名/仓库名）和令牌');
  const call=(path='',method='GET',body,etag)=>request('github',{repo,token,path,method,body,etag});
  async function verify(){
    const r=await call();
    if(r.status!==200)failure(r);
    if(r.data.private!==true||r.data.full_name?.toLowerCase()!==repo.toLowerCase())throw Error('仅允许备份到已核实的私有仓库');
    if(!r.data.default_branch)throw Error('请先在仓库中创建 README 初始化默认分支');
    return r.data.default_branch;
  }
  const branch=await verify();
  const read=(path,etag)=>call(path,'GET',undefined,etag);
  return {
    async get(path,etag){
      const r=await read(path,etag);
      if(r.status===304&&etag)return {unchanged:true};
      if(r.status===404){await verify();return null;}
      if(r.status!==200)failure(r);
      if(!r.data.content||r.data.encoding!=='base64'||!r.data.sha)throw Error('备份文件无效或过大');
      return {sha:r.data.sha,etag:r.etag,body:atob(r.data.content)};
    },
    async put(path,body,sha){
      const r=await call(path,'PUT',{message:'Update encrypted reader backup',branch,sha,content:btoa(body)});
      if(![200,201].includes(r.status))failure(r);
      return {sha:r.data.content.sha};
    },
    async list(){
      const r=await read('snapshots');
      if(r.status===404)return [];
      if(r.status!==200||!Array.isArray(r.data))failure(r);
      return r.data.filter(x=>x.type==='file').map(x=>({path:'snapshots/'+x.name,sha:x.sha}));
    },
    async remove(path,sha){
      const r=await call(path,'DELETE',{message:'Prune reader snapshot',branch,sha});
      if(r.status!==200&&r.status!==404)failure(r);
    }
  };
}
