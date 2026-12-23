export const LINE_SDK_SCRIPT_ORIGIN='https://static.line-scdn.net';
export const LINE_SDK_SCRIPT=LINE_SDK_SCRIPT_ORIGIN+'/liff/edge/2/sdk.js';
export const LINE_SDK_CONNECT_ORIGINS=['https://api.line.me','https://liffsdk.line-scdn.net'] as const;
export const LINE_WEBHOOK_PATH='/api/v1/line/webhook';
export const isLineWebhookPath=(method:string,path:string)=>method==='POST'&&path===LINE_WEBHOOK_PATH;
export const isLineApiPath=(path:string)=>['/api/v1/auth/line/config','/api/v1/auth/line/session','/api/v1/me/line','/api/v1/me/line/link','/api/v1/me/line/unlink',LINE_WEBHOOK_PATH].includes(path);
export function lineLiffUrl(liffId:string,place?:string){return `https://liff.line.me/${encodeURIComponent(liffId)}${place?'?to='+encodeURIComponent(place):''}`;}
