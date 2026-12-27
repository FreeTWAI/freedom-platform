import {useLanguage} from '../language';

export function ListingToggle({checked,disabled,onChange,creating=false}:{
  checked:boolean;disabled:boolean;onChange:(value:boolean)=>void;creating?:boolean;
}){
  const {t}=useLanguage();
  return <div className="listing-toggle">
    <label><input type="checkbox" checked={checked} disabled={disabled} onChange={e=>onChange(e.target.checked)}/>{t('listing.label')}</label>
    <p className="field-hint">{t('listing.hint')} {creating&&t('listing.first')} <a href="/rules">{t('wall.rules')}</a> · <a href="/privacy">{t('wall.privacy')}</a></p>
  </div>;
}
