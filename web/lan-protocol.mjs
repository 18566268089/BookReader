import {chapterHash,mergeLibrary,prepareLibrary} from './lan-library.mjs';

import {combineDeletes,filterDeleted} from './deletions.mjs';
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const digest=async text=>new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(text)));
function b64(bytes){
  let s='';
  for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(s);
}
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const deviceId=async key=>Array.from((await digest(key)).slice(0,8),n=>n.toString(16).padStart(2,'0')).join('');
const curve={name:'ECDH',namedCurve:'P-256'};
function check(ok){if(!ok)throw Error('同步数据无效，已中止连接');}

export async function createIdentity(){
  const keys=await crypto.subtle.generateKey(curve,false,['deriveBits']);
  const pub=b64(new Uint8Array(await crypto.subtle.exportKey('raw',keys.publicKey)));
  return {pub,id:await deviceId(pub),privateKey:keys.privateKey};
}

// Commit before the other device reveals its nonce. Both displays bind the same
// ordered transcript, including the requested sync mode and both public keys.
async function handshake(io,self,initiator,automatic){
  const hello=JSON.stringify([self.pub,b64(crypto.getRandomValues(new Uint8Array(32))),!!automatic]);
  let first,second;
  if(initiator){
    await io.send('SHIYE1 '+b64(await digest(hello)));
    first=hello;second=await io.read();await io.send(first);
  }else{
    const commit=await io.read();check(/^SHIYE1 [A-Za-z0-9+/]{43}=$/.test(commit));
    second=hello;await io.send(second);first=await io.read();
    check(commit==='SHIYE1 '+b64(await digest(first)));
  }
  for(const msg of [first,second]){
    check(msg.length<256);
    const [pub,nonce,mode]=JSON.parse(msg);
    check(typeof pub==='string'&&bytes(pub).length===65&&typeof nonce==='string'&&bytes(nonce).length===32&&typeof mode==='boolean');
  }
  const [pub]=JSON.parse(initiator?second:first);
  check(pub!==self.pub);
  const publicKey=await crypto.subtle.importKey('raw',bytes(pub),curve,false,[]);
  const secret=await crypto.subtle.deriveBits({name:'ECDH',public:publicKey},self.privateKey,256);
  const input=await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveKey']);
  const salt=await digest(JSON.stringify(['Shiye-LAN-1',first,second]));
  const key=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt,info:encoder.encode('sync')},input,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const code=String(new DataView(salt.buffer).getUint32(0)%1000000).padStart(6,'0');
  return {key,peer:{pub,id:await deviceId(pub),automatic:JSON.parse(first)[2],code}};
}

const limit=128*1024*1024,chunkSize=32768;
function channel(io,key,initiator){
  let sent=0,received=0,inSize=0,outSize=0;
  function params(direction,sequence){
    const iv=new Uint8Array(12);iv[0]=Number(direction);
    new DataView(iv.buffer).setUint32(8,sequence);
    return {name:'AES-GCM',iv};
  }
  async function send(value){
    const data=encoder.encode(JSON.stringify(value));
    outSize+=data.length;if(outSize>limit)throw Error('本次传输超过 128 MB，请先使用完整备份迁移');
    for(let i=0;i<data.length;i+=chunkSize){
      const part=data.subarray(i,i+chunkSize),packet=new Uint8Array(part.length+1);
      packet[0]=Number(i+chunkSize>=data.length);packet.set(part,1);
      await io.send(b64(new Uint8Array(await crypto.subtle.encrypt(params(initiator,sent++),key,packet))));
    }
  }
  async function read(){
    const parts=[];let length=0;
    for(;;){
      const packet=new Uint8Array(await crypto.subtle.decrypt(params(!initiator,received++),key,bytes(await io.read())));
      check(packet.length>=2&&packet.length<=chunkSize+1&&packet[0]<=1);
      length+=packet.length-1;inSize+=packet.length-1;check(inSize<=limit);
      parts.push(packet.subarray(1));if(packet[0])break;
      check(packet.length===chunkSize+1);
    }
    const data=new Uint8Array(length);let offset=0;
    for(const part of parts){data.set(part,offset);offset+=part.length;}
    return JSON.parse(decoder.decode(data));
  }
  return {send,read,async exchange(value){
    if(initiator){await send(value);return read();}
    const remote=await read();await send(value);return remote;
  }};
}

export async function syncSession({io,self,initiator,automatic=false,trusted=()=>false,authorize,snapshot,validate,apply,status=()=>{}}){
  const {key,peer}=await handshake(io,self,initiator,automatic);
  const wire=channel(io,key,initiator);
  // Check key possession before showing a request. No library data before mutual consent.
  const known=trusted(peer);
  const otherKnown=await wire.exchange(known?'known':'new');
  check(otherKnown==='known'||otherKnown==='new');
  peer.paired=known&&otherKnown==='known';
  if(peer.automatic&&!peer.paired)throw Error('请手动重新配对');
  if(!await authorize(peer))throw Error('已取消同步');
  status('等待对方确认…');
  check(await wire.exchange('accept')==='accept');
  status('正在比对书架和书源…');
  const original=await snapshot();
  // A cloud placeholder has no local body to offer the other device.
  const local=await prepareLibrary({...original,books:original.books.filter(b=>!b.cloudHash)});
  const manifest=await wire.exchange({deleted:original.syncDeletes?original.deleted:undefined,bookSources:local.bookSources,entries:local.entries.map(({meta,hash})=>({meta,hash}))});
  check(Array.isArray(manifest?.entries)&&manifest.entries.length<=1000&&Array.isArray(manifest.bookSources));
  const cache=new Map(local.entries.map(x=>[x.hash,x.chapters]));
  const other=new Set(manifest.entries.map(x=>x.hash));
  const upload=async()=>{
    const sent=new Set(other);
    for(const {hash,chapters} of local.entries)if(!sent.has(hash)){await wire.send(chapters);sent.add(hash);}
  };
  const download=async()=>{
    for(const item of manifest.entries){
      check(/^[a-f0-9]{64}$/.test(item.hash));
      if(!cache.has(item.hash)){
        const chapters=await wire.read();check(Array.isArray(chapters)&&await chapterHash(chapters)===item.hash);
        cache.set(item.hash,chapters);
      }
      item.chapters=cache.get(item.hash);
    }
  };
  status('正在同步正文、进度和笔记…');
  if(initiator){await upload();await download();}else{await download();await upload();}
  validate({version:1,bookSources:manifest.bookSources,books:manifest.entries.map(({meta,chapters})=>({...meta,chapters}))});
  const combined=mergeLibrary(await prepareLibrary(original),manifest);
  const merged=validate(original.syncDeletes?await filterDeleted(combined,combineDeletes(original.deleted,manifest.deleted)):combined);
  check(await wire.exchange('ready')==='ready');
  await apply(merged,original);
  check(await wire.exchange('saved')==='saved');
  return peer;
}
