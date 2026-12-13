const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const stopCodes=new Set(['ERR_BACKEND_OUTDATED','ERR_CHAPTER_VERIFICATION','ERR_CHAPTER_LOGIN','ERR_CHAPTER_BLOCKED']);

// This queue has no dependency on the current screen. Reading and navigation
// can continue while each asynchronous request is in flight.
export async function runDownloadQueue({chapters,completed=[],fetchChapter,shouldStop=()=>false,onProgress=()=>{},onRetry=()=>{},onAttemptError=()=>{},onChapter=()=>{},onFailure=()=>{},delay=sleep}){
  const cached=new Set(completed.map(c=>c.url));let structuralFailures=0,pauseReason='';
  for(let index=0;index<chapters.length;index++){
    if(shouldStop())break;
    const chapter=chapters[index];if(cached.has(chapter.url))continue;
    await onProgress({chapter,index,total:chapters.length});
    let result,error;
    for(let attempt=0;attempt<3&&!shouldStop();attempt++){
      try{result=await fetchChapter(chapter);break;}
      catch(err){
        error=err;await onAttemptError(err,chapter);
        if(err.retryable===false||stopCodes.has(err.code))break;
        if(attempt<2&&!shouldStop()){await onRetry(err,chapter,attempt+1);await delay(2000*(attempt+1));}
      }
    }
    if(result){await onChapter(result);cached.add(chapter.url);structuralFailures=0;}
    else if(!shouldStop()){
      await onFailure(error||new Error('抓取失败'),chapter);
      structuralFailures=error?.retryable===false?structuralFailures+1:0;
      if(stopCodes.has(error?.code))pauseReason=error.message;
      else if(structuralFailures>=3)pauseReason='连续 3 章正文识别失败，已暂停。请查看失败页面诊断。';
      if(pauseReason)break;
    }
    if(!shouldStop())await delay(1000);
  }
  return {stopped:shouldStop()||!!pauseReason,pauseReason};
}
