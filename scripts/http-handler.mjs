import fs from 'node:fs/promises';
import path from 'node:path';
import {fetchPage} from './network.mjs';
import {createLanTransport} from './lan-transport.mjs';
import {githubRequest} from './github.mjs';
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.json':'application/json'};
export function createHandler({root,port,fetchRemote=fetchPage,getStatus,github=githubRequest}) {
  root=path.resolve(root);let pending=0;
  const lan=createLanTransport();
  return async(req,res)=>{
    const origin=`http://127.0.0.1:${port}`;
    const send=(status,data,type='application/json; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});res.end(typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data));};
    if(req.headers.host!==`127.0.0.1:${port}`)return send(403,{error:'不允许的主机'});
    let url;try{url=new URL(req.url,origin);}catch{return send(400,{error:'网址无效'});}
    if(url.pathname==='/api/status'){
      if(req.method!=='GET')return send(405,{error:'Method not allowed'});
      if(!getStatus)return send(503,{error:'后台状态不可用'});
      try{send(200,await getStatus());}catch{send(503,{error:'无法读取后台版本，请重新启动阅读器'});}
      return;
    }
    if(url.pathname==='/api/github'){
      if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-bookreader']!=='1')return send(403,{error:'请从阅读器界面发起请求'});
      try{
        const parts=[];let size=0;
        for await(const chunk of req){size+=chunk.length;if(size>1200000)throw Error('备份分块过大');parts.push(Buffer.from(chunk));}
        send(200,await github(JSON.parse(Buffer.concat(parts).toString('utf8'))));
      }catch(err){send(400,{error:err.message});}
      return;
    }
    if(url.pathname==='/api/lan'){
      if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-bookreader']!=='1')return send(403,{error:'请从阅读器界面发起请求'});
      try{
        let body='';
        for await(const chunk of req){body+=chunk;if(body.length>65536)throw Error('同步请求过大');}
        send(200,{value:await lan(JSON.parse(body))});
      }catch(err){send(400,{error:err.message});}
      return;
    }
    if(url.pathname==='/api/fetch'){
      if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-bookreader']!=='1')return send(403,{error:'请从阅读器界面发起请求'});
      if(pending>=3)return send(429,{error:'请求过多，请稍后再试'});
      pending++;
      try{
        let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw new Error('请求过长');}
        const data=JSON.parse(body);send(200,await fetchRemote(data.url,data.search));
      }catch(error){send(400,{error:error.message,...(error.code==='ERR_RESTRICTED_ADDRESS'?{code:error.code}:{})});}finally{pending--;}
      return;
    }
    if(req.method!=='GET'&&req.method!=='HEAD')return send(405,{error:'Method not allowed'});
    try{
      const relative=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname);
      // Reject Windows separators consistently, including on Linux CI.
      if(relative.includes('\\'))return send(403,{error:'Forbidden'});
      const full=path.resolve(root,'.'+relative);
      if(!full.startsWith(root+path.sep))return send(403,{error:'Forbidden'});
      const content=await fs.readFile(full);send(200,req.method==='HEAD'?Buffer.alloc(0):content,types[path.extname(full)]||'application/octet-stream');
    }catch{send(404,'Not found','text/plain');}
  };
}
