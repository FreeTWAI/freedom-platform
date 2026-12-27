// Operator-only CLI. A campaign ID is single use, even after an ambiguous transport failure.
import {createHash} from 'node:crypto';
import {open, mkdir, lstat, type FileHandle} from 'node:fs/promises';
import {constants} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';

const id=z.string().regex(/^U[0-9a-f]{32}$/);
const campaign=z.strictObject({
  id:z.uuidv4(), mode:z.enum(['push','broadcast']), text:z.string().trim().min(1).max(5000),
  recipients:z.array(id).min(1).max(500), consentConfirmed:z.literal(true),
  maxRecipients:z.number().int().positive().max(500), monthlyCap:z.number().int().positive().safe(),
  botId:id,
});

type Options={
  input:unknown; token?:string; confirm?:string;
  transport?:(url:string,init:RequestInit)=>Promise<Response>;
  log?:(message:object)=>void;
  record:(event:object)=>unknown;
};
export async function notify({input,token,confirm,transport=fetch,log=console.log,record}:Options){
  const parsed=campaign.safeParse(input);
  if(!parsed.success||!token)throw Error('invalid_configuration');
  const plan=parsed.data;
  const size=plan.recipients.length;
  if(size>plan.maxRecipients||new Set(plan.recipients).size!==size||
     (plan.mode==='push'?size!==1:size<2))throw Error('invalid_audience');
  const api=async (path:string,body?:object)=>{
    const headers={Authorization:'Bearer '+token};
    if(body)Object.assign(headers,{'Content-Type':'application/json','X-Line-Retry-Key':plan.id});
    const response=await transport('https://api.line.me/v2/bot/'+path,{
      method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,
      redirect:'error',signal:AbortSignal.timeout(8000),
    });
    if(!response.ok)throw Error('line_request_failed');
    if(!body)return response.json();
  };
  const info=await api('info');
  if(info.userId!==plan.botId)throw Error('wrong_account');
  const quota=await api('message/quota');
  const usage=await api('message/quota/consumption');
  if(!Number.isSafeInteger(usage.totalUsage)||usage.totalUsage<0||
     !(quota.type==='none'||(quota.type==='limited'&&Number.isSafeInteger(quota.value))))throw Error('quota_unavailable');
  const cap=quota.type==='none'?plan.monthlyCap:Math.min(plan.monthlyCap,quota.value);
  if(usage.totalUsage+size>cap)throw Error('quota_exceeded');
  const digest=createHash('sha256').update(JSON.stringify(plan)).digest('hex');
  const summary={id:plan.id,mode:plan.mode,count:size,digest,usage:usage.totalUsage,cap};
  const approval=plan.mode+'-'+size+'-'+digest.slice(0,16);
  if(confirm===undefined){log({...summary,approval});return;}
  if(approval!==confirm)throw Error('confirmation_mismatch');
  await record({...summary,state:'pending'});
  const multicast=plan.mode==='broadcast';
  try{
    await api(multicast?'message/multicast':'message/push',{
      to:multicast?plan.recipients:plan.recipients[0],messages:[{type:'text',text:plan.text}],
    });
  }catch{
    await record({...summary,state:'unconfirmed'});
    throw Error('unconfirmed');
  }
  await record({...summary,state:'accepted'});
  log({id:plan.id,state:'accepted',count:size});
}

async function main(){
  const [file,flag,approval,...rest]=process.argv.slice(2);
  if(!file||rest.length||(flag!==undefined&&(flag!=='--confirm'||!approval)))throw Error('usage');
  const f=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let input;
  try{
    const stat=await f.stat();
    if(!stat.isFile()||stat.uid!==process.getuid?.()||(stat.mode&0o077)||stat.size>65536)throw Error('private_file_required');
    input=JSON.parse(await f.readFile('utf8'));
  }finally{await f.close();}
  const root=join(homedir(),'.local','state','freedom-line','audit');
  await mkdir(root,{recursive:true,mode:0o700});
  const stat=await lstat(root);
  if(!stat.isDirectory()||stat.uid!==process.getuid?.()||(stat.mode&0o077))throw Error('private_directory_required');
  let audit:FileHandle|undefined;
  try{
    await notify({input,token:process.env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN,confirm:approval,
      record:async entry=>{
        if(!audit)audit=await open(join(root,campaign.parse(input).id+'.jsonl'),'wx',0o600);
        await audit.writeFile(JSON.stringify({at:new Date().toISOString(),...entry})+'\n');
        await audit.sync();
      }});
  }finally{await audit?.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(error=>{
    const safe=['usage','invalid_configuration','invalid_audience','wrong_account','quota_exceeded','quota_unavailable','confirmation_mismatch','private_file_required','private_directory_required'];
    console.error(safe.includes(error.message)?error.message:'LINE request not confirmed. Check the private audit before retrying.');
    process.exitCode=1;
  });
}
