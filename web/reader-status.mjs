export function readerClock(date=new Date()){
  return `${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`;
}
export function batteryDisplay(status){
  const level=status?.level;
  const percent=typeof level==='number'&&Number.isFinite(level)&&level>=0&&level<=1?Math.round(level*100):null;
  return {percent,text:percent===null?'—':`${percent}%`,charging:percent!==null&&status?.charging===true};
}
