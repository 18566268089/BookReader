import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

export const runtimeFiles=['scripts/server.mjs','scripts/http-handler.mjs','scripts/lan-transport.mjs','scripts/github.mjs','scripts/windows-update.mjs','web/release.mjs','scripts/network.mjs','scripts/address-policy.mjs','scripts/backend-status.mjs','scripts/restart-service.mjs','scripts/launch.mjs','web/core.mjs','web/backend-check.mjs'];
export async function backendBuild(projectRoot){
  const hash=createHash('sha256');
  for(const file of runtimeFiles){hash.update(file);hash.update(await fs.readFile(path.join(projectRoot,file)));}
  return hash.digest('hex').slice(0,20);
}

export async function createBackendStatus(webRoot){
  const projectRoot=await fs.realpath(path.resolve(webRoot,'..'));
  const normalized=process.platform==='win32'?projectRoot.toLowerCase():projectRoot;
  const projectId=createHash('sha256').update(normalized).digest('hex').slice(0,20);
  const loadedBuild=await backendBuild(projectRoot);
  // An older server can serve this static identity file without understanding
  // the new status API. This lets the launcher verify the exact project first.
  await fs.writeFile(path.join(webRoot,'runtime-identity.json'),JSON.stringify({app:'bookreader',projectId}));
  return async()=>({app:'bookreader',protocol:1,projectId,pid:process.pid,loadedBuild,diskBuild:await backendBuild(projectRoot)});
}
