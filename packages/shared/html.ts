/** Text and quoted HTML attributes only; not a URL or script sanitizer. */
export function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export const DEFAULT_PUBLIC_IMAGE='/brand/freedom-workshop.webp';
export const robotsPolicy=(indexable:boolean)=>indexable?'index,follow':'noindex,nofollow';

export function publicPageMeta(options:{
  origin:string;path:string;title:string;description:string;imagePath?:string;indexable:boolean;
  webpSize?:{width:number;height:number};
}) {
  const {origin,path,indexable,imagePath=DEFAULT_PUBLIC_IMAGE}=options;
  const url=escapeHtml(new URL(path,origin).href);
  const image=escapeHtml(new URL(imagePath,origin).href);
  const title=escapeHtml(options.title);
  const description=escapeHtml([...options.description.replace(/[\u0000-\u001f\u007f\s]+/g,' ').trim()].slice(0,160).join(''));
  const brand=imagePath===DEFAULT_PUBLIC_IMAGE;
  const size=brand?{width:1280,height:720}:options.webpSize;
  return `<title>${title}｜自由工坊</title><link rel="canonical" href="${url}">
<meta name="description" content="${description}"><meta name="robots" content="${robotsPolicy(indexable)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="自由工坊">
<meta property="og:locale" content="zh_TW"><meta property="og:url" content="${url}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${description}">
<meta property="og:image" content="${image}">${size?`<meta property="og:image:type" content="image/webp"><meta property="og:image:width" content="${size.width}"><meta property="og:image:height" content="${size.height}">`:''}
<meta property="og:image:alt" content="${brand?'自由工坊':title}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${image}">`;
}
