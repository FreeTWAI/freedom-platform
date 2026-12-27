import {lazy} from 'react';
import type {PortalClient} from '../api';
import {PageLoadBoundary} from '../LazyPage';

const MemberRecommendations=lazy(()=>import('./MemberRecommendations').then(module=>({default:module.MemberRecommendations})));

export function HomeRecommendations({client}:{client:PortalClient}) {
  return <PageLoadBoundary label="推薦夥伴"><MemberRecommendations client={client}/></PageLoadBoundary>;
}
