import {createContext,useContext,useEffect,useMemo,useState,type ReactNode} from 'react';
import type {InterfaceMessage} from './interface-messages';
import zhHant from './interface-locales/zh-Hant';

export const LANGUAGES=[['zh-Hant','繁體中文'],['en','English'],['ja','日本語'],['ko','한국어'],['es','Español']] as const;
export type InterfaceLanguage=typeof LANGUAGES[number][0];
export type LanguagePreference='auto'|InterfaceLanguage;
export const LANGUAGE_STORAGE_KEY='freedom-interface-language-v1';
const tables:Partial<Record<InterfaceLanguage,Readonly<Record<InterfaceMessage,string>>>>={'zh-Hant':zhHant};
const loaders={en:()=>import('./interface-locales/en'),ja:()=>import('./interface-locales/ja'),ko:()=>import('./interface-locales/ko'),es:()=>import('./interface-locales/es')};
const loading:Partial<Record<InterfaceLanguage,Promise<void>>>={};
const retryUrls:Partial<Record<InterfaceLanguage,string>>={};
export function loadInterfaceLanguage(language:InterfaceLanguage):Promise<void>{
  if(language==='zh-Hant'||tables[language])return Promise.resolve();
  if(loading[language])return loading[language];
  const retryUrl=retryUrls[language];
  const request:Promise<{default:typeof zhHant}>=retryUrl?import(/* @vite-ignore */ retryUrl):loaders[language]();
  const pending=request.then(({default:table})=>{tables[language]=table;},(error:unknown)=>{
    // Browsers can cache a failed import. Give only this locale's same-origin chunk a fresh URL on the next choice.
    const failed=error instanceof TypeError&&error.message.match(/(?:^|\s)(https?:\/\/[^\s/]+)(\/assets\/(en|ja|ko|es)-[\w-]+\.js)(?:\?locale-retry=(\d+))?$/);
    if(failed&&typeof location!=='undefined'&&failed[1]===location.origin&&failed[3]===language){
      retryUrls[language]=`${location.origin}${failed[2]}?locale-retry=${Number(failed[4]??0)+1}`;
    }
    throw error;
  }).finally(()=>{delete loading[language];});
  loading[language]=pending;
  return pending;
}
const validPreference=(value:unknown):value is LanguagePreference=>value==='auto'||LANGUAGES.some(([language])=>language===value);
function browserLanguage():InterfaceLanguage{
  for(const raw of navigator.languages?.length?navigator.languages:[navigator.language]){
    const code=raw.toLowerCase().split('-')[0];
    if(code==='zh')return 'zh-Hant';
    if(code==='en'||code==='ja'||code==='ko'||code==='es')return code;
  }
  return 'en';
}
function storedPreference():LanguagePreference{
  try{const value=localStorage.getItem(LANGUAGE_STORAGE_KEY);if(validPreference(value))return value;}catch{/* Storage may be disabled. */}
  return 'auto';
}
export function prepareInterfaceLanguage():Promise<void>{
  const preference=storedPreference(),language=preference==='auto'?browserLanguage():preference;
  return new Promise(resolve=>{
    const timeout=setTimeout(resolve,2000);
    void loadInterfaceLanguage(language).catch(()=>{}).then(()=>{clearTimeout(timeout);resolve();});
  });
}
export function interfaceText(language:InterfaceLanguage,key:InterfaceMessage,values:Record<string,string|number>={}){
  // A language whose table has not arrived yet reads as Traditional Chinese.
  const text=(tables[language]??zhHant)[key];
  return text.replace(/\{([a-zA-Z]+)\}/g,(match,name)=>Object.hasOwn(values,name)?String(values[name]):match);
}
type LanguageContext={language:InterfaceLanguage;preference:LanguagePreference;selectLanguage:(preference:LanguagePreference)=>void;t:(key:InterfaceMessage,values?:Record<string,string|number>)=>string};
const Context=createContext<LanguageContext>({language:'zh-Hant',preference:'zh-Hant',selectLanguage:()=>{},t:(key,values)=>interfaceText('zh-Hant',key,values)});

/** Device-local, non-secret preference. Language changes never remount a form. */
export function LanguageProvider({children}:{children:ReactNode}){
  const [preference,setPreference]=useState<LanguagePreference>(storedPreference),[detected,setDetected]=useState(browserLanguage);
  const wanted=preference==='auto'?detected:preference;
  const [language,setLanguage]=useState<InterfaceLanguage>(()=>tables[wanted]?wanted:'zh-Hant');
  useEffect(()=>{
    let current=true;
    void loadInterfaceLanguage(wanted).then(()=>{if(current)setLanguage(wanted);}).catch(()=>{});
    return()=>{current=false;};
  },[wanted,preference]);
  useEffect(()=>{
    const sync=()=>setDetected(browserLanguage());
    const storage=(event:StorageEvent)=>{if(event.key===LANGUAGE_STORAGE_KEY||event.key===null)setPreference(storedPreference());};
    window.addEventListener('languagechange',sync);window.addEventListener('storage',storage);
    return()=>{window.removeEventListener('languagechange',sync);window.removeEventListener('storage',storage);};
  },[]);
  useEffect(()=>{document.documentElement.lang=language;},[language]);
  const value=useMemo<LanguageContext>(()=>({language,preference,selectLanguage(next){
    if(!validPreference(next))return;setPreference(next);
    try{if(next==='auto')localStorage.removeItem(LANGUAGE_STORAGE_KEY);else localStorage.setItem(LANGUAGE_STORAGE_KEY,next);}catch{/* Keep the usable in-memory choice. */}
  },t:(key,values)=>interfaceText(language,key,values)}),[language,preference]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const useLanguage=()=>useContext(Context);
export function LanguagePicker({className='',showScope=false}:{className?:string;showScope?:boolean}){
  const {preference,selectLanguage,t}=useLanguage();
  return <div className={`language-picker ${className}`}><label><span>語言</span><select aria-label="語言" value={preference} onChange={event=>selectLanguage(event.target.value as LanguagePreference)}>
    <option value="auto">{t('language.auto')}</option>{LANGUAGES.map(([id,name])=><option key={id} value={id} lang={id}>{name}</option>)}
  </select></label>{showScope&&<p className="field-hint">{t('language.scope')}</p>}</div>;
}
