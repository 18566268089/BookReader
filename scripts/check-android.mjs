import {fileURLToPath} from 'node:url';
import {detectAndroidEnvironment,printAndroidEnvironment} from './android-environment.mjs';
try{
  const result=await detectAndroidEnvironment({projectRoot:fileURLToPath(new URL('../',import.meta.url))});
  printAndroidEnvironment(result);if(result.missing.length)process.exitCode=1;
}catch(error){console.error('环境检查失败：'+error.message);process.exitCode=1;}
