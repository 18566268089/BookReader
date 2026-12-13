export function backendIsCurrent(status){
  return status?.app==='bookreader'&&status.protocol===1&&typeof status.loadedBuild==='string'&&status.loadedBuild.length>0&&status.loadedBuild===status.diskBuild;
}
export function staleBackendError(){
  return Object.assign(new Error('后台仍在运行旧版抓取代码。请双击 Restart-BookReader-Mobile.cmd 重启服务，再重新解析；仅刷新页面不会更新后台。'),{code:'ERR_BACKEND_OUTDATED',retryable:false});
}
export async function checkBackend(fetchImpl=fetch){
  let response;
  try{response=await fetchImpl('/api/status',{cache:'no-store',signal:AbortSignal.timeout(5000)});}
  catch{throw new Error('无法连接阅读器后台，请重新运行启动脚本');}
  if(!response.ok)throw staleBackendError();
  let status;try{status=await response.json();}catch{throw staleBackendError();}
  if(!backendIsCurrent(status))throw staleBackendError();
  return status;
}
