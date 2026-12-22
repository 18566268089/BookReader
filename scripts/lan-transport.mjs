import net from 'node:net';
import dgram from 'node:dgram';
import os from 'node:os';
import {once} from 'node:events';

const PORT=47839,MAX=48000;
const privateIp=ip=>net.isIPv4(ip)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
const interfaces=()=>Object.values(os.networkInterfaces()).flat().filter(x=>!x.internal&&privateIp(x.address));
const number=ip=>ip.split('.').reduce((n,x)=>(n<<8)|Number(x),0);
function broadcast({address,netmask}){
  const bits=number(address)|~number(netmask);
  return [24,16,8,0].map(i=>(bits>>>i)&255).join('.');
}
export function localAddress(ip,nets=interfaces()){
  return privateIp(ip)&&!nets.some(x=>x.address===ip)&&nets.some(x=>
    ((number(x.address)^number(ip))&number(x.netmask))===0&&ip!==broadcast(x));
}

// One stream per reader. Stop reading when the browser isn't draining it.
export function frameStream(socket){
  socket.on('error',()=>socket.destroy());
  socket.setTimeout(90000,()=>socket.destroy());
  socket.setNoDelay(true);
  const chunks=socket.iterator({destroyOnReturn:false});
  let buf=Buffer.alloc(0);
  async function take(n){
    while(buf.length<n){
      const {value,done}=await chunks.next();
      if(done)throw Error('对方已断开或取消同步');
      buf=buf.length?Buffer.concat([buf,value]):value;
    }
    const out=buf.subarray(0,n);buf=buf.subarray(n);return out;
  }
  return {
    async read(){
      const n=(await take(4)).readUInt32BE();
      if(!n||n>MAX)throw Error('无效的同步消息');
      return (await take(n)).toString('utf8');
    },
    async send(text){
      const n=Buffer.byteLength(text);
      if(!n||n>MAX)throw Error('无效的同步消息');
      const frame=Buffer.allocUnsafe(n+4);frame.writeUInt32BE(n);frame.write(text,4);
      await new Promise((resolve,reject)=>socket.write(frame,err=>err?reject(err):resolve()));
    }
  };
}

export function createLanTransport(){
  let server,udp,timer,owner,id,stream,socket,incoming='',lastBroadcast=0;
  const peers=new Map();
  function drop(){
    const s=socket;socket=stream=null;incoming='';
    if(s){s.end();s.setTimeout(1000,()=>s.destroy());}
  }
  function stop(){
    clearTimeout(timer);drop();peers.clear();owner=null;
    server?.close();server=null;
    if(udp){try{udp.close();}catch{}udp=null;}
  }
  function attach(s){
    socket=s;stream=frameStream(s);
    s.once('close',()=>{if(s===socket)incoming='';});
  }
  function lease(){
    clearTimeout(timer);timer=setTimeout(stop,100000);timer.unref();
  }
  async function start(){
    if(!interfaces().length)throw Error('未找到局域网，请连接 Wi-Fi 或有线网络');
    server=net.createServer(s=>{
      if(socket&&!socket.destroyed||!localAddress(s.remoteAddress)){s.destroy();return;}
      attach(s);incoming=s.remoteAddress;
    });
    server.listen(PORT,'0.0.0.0');await once(server,'listening');server.on('error',stop);
    udp=dgram.createSocket('udp4');
    udp.on('message',(data,info)=>{
      const msg=data.toString();
      if(!/^SHIYE1 [a-f0-9]{16}$/.test(msg)||!localAddress(info.address)||msg.slice(7)===id)return;
      if(peers.size<64||peers.has(info.address))peers.set(info.address,{id:msg.slice(7),seen:Date.now()});
    });
    try{udp.bind(PORT);await once(udp,'listening');udp.on('error',()=>{});udp.setBroadcast(true);}
    catch{try{udp.close();}catch{}udp=null;} // Manual IPv4 entry still works.
  }
  return async({op,value='',owner:tab})=>{
    if(typeof tab!=='string'||!/^[-a-f0-9]{36}$/.test(tab)||typeof value!=='string')throw Error('同步参数错误');
    if(owner&&owner!==tab)throw Error('另一阅读器窗口正在使用局域网同步');
    if(op==='stop'){stop();return '';}
    if(op==='start'){
      if(!/^[a-f0-9]{16}$/.test(value))throw Error('设备标识无效');
      if(!owner){
        owner=tab;id=value;
        try{await start();}catch(err){stop();throw err;}
      }
      lease();return '';
    }
    if(!owner)throw Error('同步服务已关闭，请重新开启');
    lease();
    if(op==='scan'){
      const nets=interfaces(),now=Date.now();
      if(udp&&now-lastBroadcast>2500){
        lastBroadcast=now;
        for(const x of nets)udp.send('SHIYE1 '+id,PORT,broadcast(x),()=>{});
      }
      const list=[];
      for(const [ip,entry] of peers){
        if(now-entry.seen>12000)peers.delete(ip);
        else list.push(entry.id+'@'+ip);
      }
      return [nets.map(x=>x.address).join(','),incoming,list.join(',')].join('|');
    }
    if(op==='drop'){drop();return '';}
    if(op==='connect'){
      if(!localAddress(value))throw Error('请填写同一局域网内另一台设备的 IPv4 地址');
      if(socket&&!socket.destroyed)throw Error('已有设备连接，请稍后重试');
      const s=net.createConnection({host:value,port:PORT,family:4});
      attach(s);
      const timeout=setTimeout(()=>s.destroy(Error('连接超时')),6000);
      try{await once(s,'connect');}finally{clearTimeout(timeout);}
      return '';
    }
    if(!stream)throw Error('连接已关闭');
    if(op==='read')return stream.read();
    if(op==='send'){await stream.send(value);return '';}
    throw Error('不支持的同步操作');
  };
}
