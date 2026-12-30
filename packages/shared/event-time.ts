const taipei='Asia/Taipei';
let browserZone:string|undefined;
function defaultZone(){
  if(typeof window!=='undefined')return browserZone??=Intl.DateTimeFormat().resolvedOptions().timeZone;
}

const formatters=new Map<string,{day:Intl.DateTimeFormat;time:Intl.DateTimeFormat}>();
function formattersFor(timeZone:string){
  const cached=formatters.get(timeZone);
  if(cached)return cached;
  const day=new Intl.DateTimeFormat('zh-TW',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});
  const time=new Intl.DateTimeFormat('zh-TW',{timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const pair={day,time};
  if(timeZone===taipei||timeZone===defaultZone())formatters.set(timeZone,pair);
  return pair;
}

function range(start:Date,end:Date|undefined,timeZone:string){
  const {day,time}=formattersFor(timeZone);
  const first=`${day.format(start)} ${time.format(start)}`;
  if(!end)return first;
  return day.format(start)===day.format(end)
    ? `${first}–${time.format(end)}`
    : `${first} – ${day.format(end)} ${time.format(end)}`;
}

const valid=(date:Date)=>!Number.isNaN(date.getTime());

/** Missing or malformed times never throw: Intl rejects an invalid Date, and one bad row would take down the whole page. */
export function formatEventTime(starts:string,ends?:string,viewerZone=defaultZone()){
  const start=new Date(starts),parsedEnd=ends?new Date(ends):undefined;
  if(!valid(start))return '時間未定';
  const end=parsedEnd&&valid(parsedEnd)?parsedEnd:undefined;
  const primary=range(start,end,taipei);
  const local=viewerZone&&viewerZone!==taipei?range(start,end,viewerZone):primary;
  return `台灣時間 ${primary}${local===primary?'':`（你的時間：${local}）`}`;
}
