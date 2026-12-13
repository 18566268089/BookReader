import fs from 'node:fs/promises';
import path from 'node:path';
import {decodeText,parseTxt,bookText,MAX_FILE} from '../web/core.mjs';
import {readEpub,writeEpub} from '../web/epub.mjs';
const [input,output]=process.argv.slice(2);
if(!input||!output){console.error('用法：npm run convert -- 输入.txt 输出.epub\n      npm run convert -- 输入.epub 输出.txt');process.exitCode=1;}
else {
  try{
    const from=path.extname(input).toLowerCase(),to=path.extname(output).toLowerCase();
    if(!['.txt','.epub'].includes(from)||!['.txt','.epub'].includes(to))throw new Error('只支持 TXT 和 EPUB');
    if((await fs.stat(input)).size>MAX_FILE)throw new Error('文件超过 64 MB');
    const bytes=await fs.readFile(input),book=from==='.txt'?parseTxt(decodeText(bytes),path.basename(input)):await readEpub(bytes);
    await fs.writeFile(output,to==='.epub'?writeEpub(book):bookText(book),{flag:'wx'});
    console.log(`转换完成：${output}（${book.chapters.length} 章）`);
  }catch(e){console.error('转换失败：'+e.message);process.exitCode=1;}
}
