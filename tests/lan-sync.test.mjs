import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook} from '../web/core.mjs';
import {prepareLibrary,mergeLibrary} from '../web/lan-library.mjs';
import {createIdentity,syncSession} from '../web/lan-protocol.mjs';
import {localAddress,frameStream} from '../scripts/lan-transport.mjs';
import {Duplex,PassThrough} from 'node:stream';

const sample=()=>makeBook({title:'花',author:'梅',chapters:[{title:'甲',text:'春'},{title:'乙',text:'夏'}]});
test('identical imports coalesce, latest reread wins, annotations and sources survive repeated sync',async()=>{
  const a=sample(),b=sample(),c=sample();c.chapters[0].text='不同版本';
  a.lastReadAt=2;a.position={chapter:1,ratio:.8};a.favorite=true;
  b.lastReadAt=3;b.position={chapter:0,ratio:.2};b.notes=[{id:'n',chapter:1,ratio:0,text:'摘录',quote:''}];
  const left={books:[a],bookSources:[{id:'l',url:'https://a.example/'}]};
  const right={books:[b,c],bookSources:[{id:'r',url:'https://a.example/'},{id:'s',url:'https://b.example/'}]};
  const run=async local=>mergeLibrary(await prepareLibrary(local),await prepareLibrary(right));
  const merged=await run(await run(left));
  assert.equal(merged.books.length,2);assert.equal(merged.books[0].id,a.id);
  assert.deepEqual(merged.books[0].position,b.position);assert.equal(merged.books[0].notes.length,1);
  assert.equal(merged.books[0].favorite,true);assert.equal(merged.bookSources.length,2);
});
test('latest shelf toggle syncs independently of reading progress and notes',async()=>{
  const book={...sample(),online:true,sourceUrl:'https://reader.example/1/',lastReadAt:100,notes:[{id:'note',chapter:0,text:'摘录'}]};
  const hidden={...book,offShelf:true,shelfChangedAt:20,lastReadAt:10,notes:[]};
  const restored={...book,offShelf:false,shelfChangedAt:30};
  const merge=async(a,b)=>{
    const prep=x=>prepareLibrary({books:[x],bookSources:[]});
    return mergeLibrary(await prep(a),await prep(b)).books[0];
  };
  for(const [a,b] of [[hidden,book],[book,hidden]]){
    const result=await merge(a,b);
    assert.equal(result.offShelf,true);assert.equal(result.notes.length,1);assert.equal(result.lastReadAt,100);
    assert.ok(!(await merge(result,restored)).offShelf);
    assert.ok(!(await merge(restored,result)).offShelf);
  }
});
test('online chapters use URLs to remap positions, notes and bookmarks without erasing cached text',async()=>{
  const a=sample(),b=sample();
  for(const x of [a,b]){x.sourceUrl='https://a.example/';x.chapters.forEach((c,i)=>c.url=x.sourceUrl+i);}
  b.chapters[1].text='';b.chapters.unshift({title:'序',text:'序言',url:b.sourceUrl+'pre'});b.online=true;
  a.lastReadAt=4;a.position.chapter=1;a.bookmarks=[{id:'m',chapter:0,ratio:0,title:'甲'}];
  const prep=x=>prepareLibrary({books:[x],bookSources:[]});
  const {books:[m]}=mergeLibrary(await prep(a),await prep(b));
  assert.equal(m.position.chapter,2);assert.equal(m.chapters[2].text,'夏');assert.equal(m.bookmarks[0].chapter,1);
});
test('only private addresses on a connected subnet are eligible',()=>{
  const nets=[{address:'192.168.1.8',netmask:'255.255.255.0'}];
  assert.ok(localAddress('192.168.1.9',nets));
  for(const ip of ['192.168.2.3','192.168.1.8','127.0.0.1','169.254.169.254','example.org','192.168.1.255','192.168.1.099','8.8.8.8'])assert.ok(!localAddress(ip,nets));
});

function pair(t){
  const a=new PassThrough(),b=new PassThrough();
  return [[a,b],[b,a]].map(([readable,writable])=>{
    const socket=Duplex.from({readable,writable});
    socket.setTimeout=socket.setNoDelay=()=>{};
    t.after(()=>socket.destroy());
    return {...frameStream(socket),close:()=>socket.end()};
  });
}
test('manual sync agrees on a code, encrypts multi-frame text and skips unchanged bodies on automatic sync',async t=>{
  const identities=await Promise.all([createIdentity(),createIdentity()]);
  const book=sample();book.chapters[0].text='私密的文字'.repeat(20000);
  const libraries=[{books:[book],bookSources:[{url:'https://example.org/',id:'src'}]},{books:[],bookSources:[]}];
  for(const automatic of [false,true]){
    const streams=pair(t),codes=[],traffic=[];
    await Promise.all(streams.map(async(s,i)=>syncSession({
      io:{read:s.read,send(msg){traffic.push(msg);return s.send(msg);}},
      initiator:i===0,self:identities[i],automatic,trusted:peer=>automatic&&peer.pub===identities[1-i].pub,
      authorize:peer=>{assert.equal(peer.paired,automatic);codes.push(peer.code);return true;},
      snapshot:()=>libraries[i],validate:x=>x,apply:data=>{libraries[i]=data;}
    }).finally(s.close)));
    assert.equal(codes.length,2);assert.equal(codes[0],codes[1]);
    assert.equal(libraries[1].books[0].chapters[0].text,book.chapters[0].text);
    assert.equal(libraries[1].bookSources.length,1);
    assert.ok(!traffic.join('').includes('私密的文字'));
    assert.equal(traffic.some(m=>m.length>32000),!automatic);
  }
});
test('revoked automatic pairing, refusal or a tampered frame stops before sending any library',async t=>{
  for(const mode of ['revoked','refused','tamper']){
    const streams=pair(t);
    let reads=0;
    const results=await Promise.allSettled(streams.map(async(s,i)=>syncSession({
      self:await createIdentity(),initiator:i===0,automatic:mode==='revoked',trusted:()=>i===0,
      io:{read:s.read,send:msg=>s.send(mode==='tamper'&&msg.startsWith('[')&&!i?msg.replace('false','true'):msg)},
      authorize:()=>mode!=='refused'||i===0,snapshot(){reads++;throw Error('unexpected snapshot');}
    }).finally(s.close)));
    assert.ok(results.every(r=>r.status==='rejected'));assert.equal(reads,0);
  }
});
