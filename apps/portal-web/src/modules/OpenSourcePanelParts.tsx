import type { ProjectSkillBook } from './SkillPublication';

type SourceVersion={version_id:string;commit_sha:string;license_spdx:string;license_evidence_url:string|null;is_fork:boolean;archived:boolean;readme_url:string;inspected_at:string};
export type Project={sharing_withdrawn_at?:string|null;project_id:string;owner_ref:string;owner_name:string;title:string;description:string;use_notes:string;demo_url:string|null;repository_url:string;repository_full_name:string;repository_id:string;relationship:string;aggregate_version:number;current_version:SourceVersion;skill_book?:ProjectSkillBook|null};

export function SafeLink({href,children}:{href:string;children:React.ReactNode}) {
  return <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{children} ↗</a>;
}
export function LoadError({error,retry}:{error:string|null;retry:()=>void}) {
  return error?<div className="banner banner-error" role="alert">{error} <button className="btn btn-ghost" type="button" onClick={retry}>重新載入</button></div>:null;
}
