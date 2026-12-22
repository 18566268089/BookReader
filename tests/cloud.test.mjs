import test from 'node:test';
import assert from 'node:assert/strict';
import {syncCloud,downloadBook,restoreSnapshot} from '../web/cloud.mjs';
import {makeBook} from '../web/core.mjs';
import {releaseInfo} from '../web/release.mjs';
import {bookKey} from '../web/deletions.mjs';

function mock(){
  const files=new Map();let rev=0;
  return {files,async get(path){return files.get(path)||null;},
    async put(path,body,sha){
      if(files.get(path)?.sha!==sha)throw Object.assign(Error('conflict'),{conflict:true});
      const data={body,sha:String(++rev)};files.set(path,data);return data;
    },
    async list(){return [...files].filter(([p])=>p.startsWith('snapshots/')).map(([path,x])=>({path,sha:x.sha}));},
    async remove(path){files.delete(path);}
  };
}
const book=()=>makeBook({title:'白云的旅行',author:'拾页',chapters:[{title:'序',text:'秘密正文'.repeat(100000)}]});
const opts={passphrase:'test-long-passphrase',includeBooks:true,includeCache:false,weekly:true};
const library=(...books)=>({version:1,books,bookSources:[],deleted:{}});
const sync=(api,data,options=opts)=>syncCloud(api,data,options,x=>x);
test('online cache appends reuse unchanged blocks and restore by chapter URL',async()=>{
  const api=mock(),a=book(),settings={...opts,includeCache:true};
  a.sourceUrl='https://books.example/list';a.online=true;a.chapters[0].url='https://books.example/1';
  await sync(api,library(a),settings);
  const count=()=>[...api.files.keys()].filter(x=>x.startsWith('objects/')).length;
  const before=count();a.chapters.push({title:'末',url:'https://books.example/2',text:'第二段'});
  a.updatedAt+=1000;
  await sync(api,library(a),settings);assert.equal(count(),before+1);
  const restored=await sync(api,library(),{...settings,mode:'pull'});
  assert.deepEqual(restored.books[0].chapters,a.chapters);
});
test('cloud transfer encrypts, splits and reuses bodies, supports on-demand recovery and snapshots',async()=>{
  const api=mock(),a=book();await sync(api,library(a));
  const objects=()=>[...api.files.keys()].filter(x=>x.startsWith('objects/')).length;
  const before=objects();assert.ok(before>1);
  for(const {body} of api.files.values()){assert.doesNotMatch(body,/白云|秘密正文/);assert.ok(body.length<1000000);}
  const b=(await sync(api,library())).books[0];assert.equal(b.chapters[0].text,'');
  const full=await downloadBook(api,b,opts);assert.deepEqual(full.chapters,a.chapters);
  a.position.ratio=.75;a.lastReadAt=100;
  await sync(api,library(a));assert.equal(objects(),before);
  const recovered=await restoreSnapshot(api,(await api.list())[0].path,opts,x=>x);
  assert.equal(recovered.books[0].position.ratio,0);
  assert.equal(recovered.books[0].chapters[0].text,a.chapters[0].text);
  await assert.rejects(sync(api,library(),{...opts,passphrase:'incorrect-secret'}));
});
test('denies empty force push, handles concurrent writes and wrong ciphertext',async()=>{
  const api=mock(),a=book();await sync(api,library(a));
  await assert.rejects(sync(api,library(),{...opts,mode:'push'}));
  const put=api.put;let count=0;
  api.put=async(...args)=>{if(args[0]==='index.json'&&count++===0)throw Object.assign(Error(),{conflict:true});return put(...args);};
  a.favorite=true;await sync(api,library(a));assert.equal(count,2);
  const entry=api.files.get('index.json');entry.body=entry.body.replace(/"cipher":"./,'"cipher":"!');
  await assert.rejects(sync(api,library()));
});
test('auto updater requires stable higher release and exact APK with digest',()=>{
  const asset={name:'BookReader-0.3.1.apk',digest:'sha256:'+'a'.repeat(64),size:10240};
  const r={tag_name:'v0.3.1',assets:[asset]};
  assert.ok(releaseInfo(r,'0.3.0'));assert.equal(releaseInfo(r,'0.4.0'),null);
  assert.equal(releaseInfo({...r,prerelease:true},'0.3.0'),null);
  assert.throws(()=>releaseInfo({...r,assets:[]},'0.3.0'));
});
test('metadata-only transfer retains local bodies, newer unfavorites and deletion markers',async()=>{
  const api=mock(),a=book(),settings={...opts,includeBooks:false};
  a.favorite=true;a.notes=[{id:'note1',createdAt:Date.now()-500,text:'note',quote:'',chapter:0,ratio:.2}];
  await sync(api,library(a),settings);
  const id=await bookKey(a),t=Date.now()+1;
  const b=structuredClone(a);b.favorite=false;b.notes=[];
  const data=library(b);data.deleted={['favorite:'+id]:t,'note:note1':t};
  const merged=await sync(api,data,settings);
  assert.equal(merged.books[0].favorite,false);assert.equal(merged.books[0].notes.length,0);
  assert.equal(merged.books[0].chapters[0].text,a.chapters[0].text);
  const restore=await sync(api,library(a),{...settings,mode:'pull'});
  assert.equal(restore.books[0].chapters[0].text,a.chapters[0].text);
  const cleared=await sync(api,{...library(),deleted:{['book:'+id]:t}},settings);
  assert.equal(cleared.books.length,0);
  assert.equal((await sync(api,library(a),settings)).books.length,0);
});
