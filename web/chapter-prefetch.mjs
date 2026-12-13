import {isChapterLoaded} from './online-reader.mjs';

export function createChapterPrefetcher({load,persist,shouldRun=()=>true,onError=()=>{},wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),interval=1000}){
  let target=null,running=null;
  function schedule(book,index){
    if(!book?.online||!isChapterLoaded(book.chapters[index])){stop();return;}
    target={book,urls:book.chapters.slice(index+1,index+4).map(c=>c.url).filter(Boolean)};
    kick();
  }
  function stop(){target=null;}
  function kick(){
    if(running||!target||!shouldRun(target.book))return;
    running=work().finally(()=>{running=null;if(target&&shouldRun(target.book))kick();});
  }
  async function work(){
    while(target){
      const plan=target,book=plan.book;
      if(!shouldRun(book))return;
      const url=plan.urls.find(url=>{const c=book.chapters.find(c=>c.url===url);return c&&!isChapterLoaded(c);});
      if(!url){if(target===plan)target=null;continue;}
      await wait(interval);
      if(target!==plan)continue;
      if(!shouldRun(book))return;
      const index=book.chapters.findIndex(c=>c.url===url);
      if(index<0||isChapterLoaded(book.chapters[index]))continue;
      try{
        await load(book,index);
        await persist(book);
      }catch(error){
        if(target===plan)target=null;
        onError(error,book,url);
      }
    }
  }
  return {schedule,stop,idle:async()=>{while(running)await running;}};
}
