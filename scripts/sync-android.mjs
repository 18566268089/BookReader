import fs from 'node:fs/promises';
import path from 'node:path';
const source=new URL('../web/',import.meta.url),target=new URL('../android/app/src/main/assets/web/',import.meta.url);
await fs.mkdir(target,{recursive:true});
await fs.cp(source,target,{recursive:true,filter:sourcePath=>path.basename(sourcePath)!=='runtime-identity.json'});
console.log('Android 阅读器资源已同步');
