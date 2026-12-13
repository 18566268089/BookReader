// Showing a notice is an explicit event. Progress renders only read its state,
// so repeated chapter updates cannot restart the auto-collapse timer.
export class TaskNotice {
  constructor({duration=4000,now=()=>Date.now(),schedule=(callback,delay)=>globalThis.setTimeout(callback,delay),cancel=id=>globalThis.clearTimeout(id),onChange=()=>{}}={}){
    this.duration=duration;this.now=now;this.schedule=schedule;this.cancel=cancel;this.onChange=onChange;this.deadline=0;this.timer=null;
  }
  get expanded(){return this.now()<this.deadline;}
  show(){
    if(this.timer!==null)this.cancel(this.timer);
    this.deadline=this.now()+this.duration;
    this.timer=this.schedule(()=>{this.timer=null;this.deadline=0;this.onChange();},this.duration);
    this.onChange();
  }
  hide(){
    if(this.timer!==null)this.cancel(this.timer);
    this.timer=null;this.deadline=0;this.onChange();
  }
}
