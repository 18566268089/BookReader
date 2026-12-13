import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const exec=promisify(execFile),script=fileURLToPath(new URL('../scripts/convert.mjs',import.meta.url));
test('conversion CLI produces readable EPUB and TXT and refuses overwrites',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bookreader-convert-')),txt=path.join(dir,'小说.txt'),epub=path.join(dir,'小说.epub'),out=path.join(dir,'还原.txt');
  await fs.writeFile(txt,'第一章 山间\n正文 <文字> & 风\n\n第二章 河流\n另一段中文。');
  await exec(process.execPath,[script,txt,epub]);assert.ok((await fs.stat(epub)).size>500);
  await exec(process.execPath,[script,epub,out]);const restored=await fs.readFile(out,'utf8');assert.match(restored,/正文 <文字> & 风/);assert.match(restored,/另一段中文/);assert.equal(restored.match(/第一章 山间/g).length,1);
  await assert.rejects(()=>exec(process.execPath,[script,epub,out]),error=>error.code===1&&error.stderr.includes('EEXIST'));
  await assert.rejects(()=>exec(process.execPath,[script,txt,path.join(dir,'out.pdf')]),error=>error.code===1&&error.stderr.includes('TXT'));
});
