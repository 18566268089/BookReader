import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {createHandler} from './http-handler.mjs';
import {launchOptions,openReader} from './launch.mjs';
import {createBackendStatus} from './backend-status.mjs';
import {readerState,stopReaderService} from './restart-service.mjs';
import {backendIsCurrent} from '../web/backend-check.mjs';
const root=fileURLToPath(new URL('../web/',import.meta.url));
const port=Number(process.env.PORT||4173);
const mobile=process.argv.includes('--mobile');
const options={port,mobile};
const getStatus=await createBackendStatus(root);
const server=http.createServer(createHandler({root,port,getStatus}));
let restarting=false;
server.on('error',async e=>{
  if(e.code==='EADDRINUSE'&&process.argv.includes('--open')&&!restarting){
    try{
      const existing=await readerState(port),local=await getStatus();
      if(existing.projectId===local.projectId&&['running','legacy'].includes(existing.kind)){
        if(!process.argv.includes('--restart')&&backendIsCurrent(existing)&&existing.loadedBuild===local.loadedBuild){
          console.log(`已连接到当前版本的阅读器：${launchOptions(options).url}`);
          await openReader(options);return;
        }
        console.log('正在重启本项目的阅读器后台，加载最新抓取代码…');
        restarting=true;await stopReaderService({port,projectId:local.projectId});
        server.listen(port,'127.0.0.1');return;
      }
    }catch(error){console.error(`自动重启未完成：${error.message}`);process.exitCode=1;return;}
  }
  console.error(e.code==='EADDRINUSE'?`端口 ${port} 已被占用。已有阅读器运行时请打开 ${launchOptions(options).url}；或设置 PORT 后重试。`:e.message);process.exitCode=1;
});
server.on('listening',async()=>{
  const {url}=launchOptions(options),status=await getStatus();console.log(`拾页 BookReader${mobile?' · 移动端调试':''} 已启动：${url}\n后台版本：${status.loadedBuild}\n按 Ctrl+C 退出。书籍保存在当前浏览器的本地数据库中。`);
  if(process.argv.includes('--open'))await openReader(options);
});
server.listen(port,'127.0.0.1');
