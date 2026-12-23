import {createHandler} from '../scripts/http-handler.mjs';
import {version} from '../web/release.mjs';

export const origin='https://bookreader.invalid';

// Send packaged requests to the same backend as the browser edition, entirely in process.
export function desktopProtocol(root,github){
  const handler=createHandler({root,port:4173,github,
    getStatus:async()=>({app:'bookreader',protocol:1,loadedBuild:version,diskBuild:version})});
  return async request=>{
    const url=new URL(request.url);
    const caller=request.headers.get('origin');
    // Chromium may omit Origin inside a protocol handler. Only our packaged
    // document can load in this session. Reject foreign origins and referrers.
    if(url.origin!==origin||(caller&&caller!==origin)||
       (request.referrer&&request.referrer!=='about:client'&&!request.referrer.startsWith(origin+'/')))
      return new Response('Forbidden',{status:403});
    const headers=Object.fromEntries(request.headers);
    headers.host='127.0.0.1:4173';
    if(request.method==='POST')headers.origin='http://127.0.0.1:4173';
    const req={url:url.pathname+url.search,method:request.method,headers,
      async *[Symbol.asyncIterator](){
        if(request.body)for await(const bytes of request.body)yield Buffer.from(bytes);
      }};
    let status,fields,response;
    await handler(req,{
      writeHead(code,values){status=code;fields=values;},
      end(data){response=new Response(data,{status,headers:fields});}
    });
    return response;
  };
}
