/** Text and quoted HTML attributes only; not a URL or script sanitizer. */
export function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export const DEFAULT_PUBLIC_IMAGE='/brand/freedom-workshop.webp';
export const PLATFORM_PREVIEW={image:'/brand/og-freedom-workshop-20261030.jpg',width:1200,height:628};
export const robotsPolicy=(indexable:boolean)=>indexable?'index,follow':'noindex,nofollow';

const descriptionLimit=160;
function descriptionText(text:string,wholeWords:boolean){
  const clean=text.replace(/[\u0000-\u001f\u007f\s]+/g,' ').trim();
  const chars=[...clean];
  const prefix=chars.slice(0,descriptionLimit).join('');
  if(!wholeWords||chars.length<=descriptionLimit)return prefix;
  const word=new Intl.Segmenter('zh-Hant',{granularity:'word'}).segment(clean).containing(prefix.length);
  return word && word.index>0 ? prefix.slice(0,word.index).trimEnd() : prefix;
}

export function publicPageMeta(options:{
  origin:string;path:string;title:string;description:string;imagePath?:string;indexable?:boolean;
  documentTitle?:string;type?:'website'|'article';shareQuery?:string;imageAlt?:string;wholeWords?:boolean;
  webpSize?:{width:number;height:number};
}) {
  const {origin,path,indexable,imagePath=DEFAULT_PUBLIC_IMAGE}=options;
  const url=escapeHtml(new URL(path,origin).href);
  const shared=options.shareQuery?url+'?'+escapeHtml(options.shareQuery):url;
  const image=escapeHtml(new URL(imagePath,origin).href);
  const title=escapeHtml(options.title);
  const description=escapeHtml(descriptionText(options.description,options.wholeWords===true));
  const jpeg=imagePath===PLATFORM_PREVIEW.image,brand=imagePath===DEFAULT_PUBLIC_IMAGE;
  const size=jpeg?PLATFORM_PREVIEW:brand?{width:1280,height:720}:options.webpSize;
  const alt=escapeHtml(options.imageAlt??(brand||jpeg?'自由工坊':options.title));
  const robots=indexable===undefined?'':`<meta name="robots" content="${robotsPolicy(indexable)}">`;
  return `<title>${escapeHtml(options.documentTitle??options.title+'｜自由工坊')}</title><link rel="canonical" href="${url}">
<meta name="description" content="${description}">${robots}
<meta property="og:type" content="${options.type??'website'}"><meta property="og:site_name" content="自由工坊">
<meta property="og:locale" content="zh_TW"><meta property="og:url" content="${shared}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${description}">
<meta property="og:image" content="${image}">${size?`<meta property="og:image:type" content="image/${jpeg?'jpeg':'webp'}"><meta property="og:image:width" content="${size.width}"><meta property="og:image:height" content="${size.height}">`:''}
<meta property="og:image:alt" content="${alt}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${image}">${options.imageAlt?`<meta name="twitter:image:alt" content="${alt}">`:''}`;
}
