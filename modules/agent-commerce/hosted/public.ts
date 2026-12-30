import {publicationCategories,type CategoriesOptions} from '../storefront/categories/model.js';
import {publicationVariants,type VariantsOptions} from '../storefront/variants/model.js';
import {publicationGallery,type GalleryOptions} from '../storefront/gallery/model.js';
import {renderPublicationLegal,type PoliciesOptions} from '../storefront/policies/model.js';
import {publicationAppearance,renderAppearance,type AppearanceOptions} from './appearance.js';
import type { Pool, PoolClient } from 'pg';
import { isolatedTransaction, bindTenantContext } from '../../../packages/resource-scopes/tenant-transaction.js';
import { publicProjection } from './publish.js';
import { StoreTemplateSchema } from '../../../contracts/guild-launchpad/v1/storefront-presentation.js';
import { SLUG_PATTERN } from './store.js';
import { parsePublicationPhotos, publicationPhotos, publicationPhotoRows } from './photo-projection.js';
import { projectPublicStoreMedia } from './media.js';

/** Read immutable projection bytes, then prove current RLS liveness. */
export async function readPublicStorePage(pool: Pool, rawSlug: string, options:AppearanceOptions = {},policiesOptions:PoliciesOptions = {},galleryOptions:GalleryOptions = {},variantsOptions:VariantsOptions = {},categoriesOptions:CategoriesOptions = {}) {
  return isolatedTransaction(pool, async q => {
    await q.query('SET TRANSACTION READ ONLY');
    return resolvePublicStorePage(q,rawSlug,options,policiesOptions,galleryOptions,variantsOptions,categoriesOptions);
  });
}

type Publication = {
  tenant_id: string; instance_id: string; storefront_shop_id: string; supply_shop_id: string;
  publication_id: string; media_sha256: string; projection: unknown; template_id: unknown;
};
const CURRENT_PUBLICATION = `SELECT p.tenant_id,p.instance_id,p.storefront_shop_id,p.supply_shop_id,pub.publication_id,pub.media_sha256,pub.projection,pub.template_id
      FROM commerce_storefront_profiles p JOIN commerce_storefront_publications pub ON pub.publication_id=p.current_publication_id AND pub.instance_id=p.instance_id AND pub.tenant_id=p.tenant_id
      JOIN commerce_shops s ON s.shop_id=p.storefront_shop_id AND s.origin='hosted'
      WHERE p.slug IS NOT NULL AND p.slug=$1`;
const LIVE_STORE = `SELECT 1 FROM commerce_resource_tenants m
      JOIN module_instances i ON i.tenant_id=m.tenant_id AND i.instance_id=m.instance_id AND i.module_key='storefront' AND i.status='active'
      JOIN tenants t ON t.tenant_id=i.tenant_id AND t.status='active'
      JOIN deployment_bindings d ON d.tenant_id=i.tenant_id AND d.instance_id=i.instance_id AND d.binding_id=i.binding_id AND d.state='active'
      JOIN commerce_resource_tenants supply ON supply.resource_kind='shop' AND supply.resource_id=$4 AND supply.tenant_id=m.tenant_id AND supply.instance_id=m.instance_id AND supply.mapping_state='confirmed'
      JOIN commerce_shops supply_shop ON supply_shop.shop_id=supply.resource_id AND supply_shop.origin='hosted'
      WHERE EXISTS (SELECT 1 FROM tenant_memberships owner
        JOIN principals principal ON principal.principal_id=owner.principal_id AND principal.kind='person' AND principal.status='active'
        JOIN users u ON u.user_id=principal.user_ref AND u.active AND NOT is_verification_test_account(u.user_id)
        WHERE owner.tenant_id=t.tenant_id AND owner.role='owner' AND owner.status='active')
        AND m.tenant_id=$1 AND m.instance_id=$2 AND m.resource_kind='shop' AND m.resource_id=$3 AND m.mapping_state='confirmed'`;

// tenant_ref is unique. Only the photo route folds this lookup into the unbound read.
const ACTIVE_SCOPE = `SELECT scope_id FROM resource_scopes WHERE kind='tenant' AND status='active' AND tenant_ref=`;
const PHOTO_PUBLICATION = `SELECT p.*, (${ACTIVE_SCOPE}p.tenant_id) AS scope_id
  FROM (${CURRENT_PUBLICATION}) p`;

// Run only after binding. Keep the exact-one liveness check, and preserve a
// live publication with zero refs so its empty manifest is still verified.
const LIVE_PHOTOS = `WITH live AS MATERIALIZED (${LIVE_STORE})
  SELECT photos.* FROM (SELECT 1 FROM live HAVING count(*)=1) authorized
  LEFT JOIN (${publicationPhotoRows('with-liveness')}) photos ON true
  ORDER BY photos.sku`;

async function readPublication(q:PoolClient, rawSlug:string, target:'page'|'photo') {
  const slug = rawSlug.toLowerCase();
  if (!SLUG_PATTERN.test(slug)) return null;
  const row = (await q.query<Publication & {scope_id?:string|null}>(
    target === 'photo' ? PHOTO_PUBLICATION : CURRENT_PUBLICATION, [slug])).rows[0];
  if (!row) return null;
  const scopeId = target === 'photo' ? row.scope_id
    : (await q.query<{scope_id:string}>(`${ACTIVE_SCOPE}$1`, [row.tenant_id])).rows[0]?.scope_id;
  if (!scopeId) return null;
  await bindTenantContext(q, { tenantId: row.tenant_id, tenantScopeId: scopeId });

  const ids = [row.tenant_id, row.instance_id, row.storefront_shop_id, row.supply_shop_id];
  let refs: Record<string, unknown>[] | undefined;
  if (target === 'photo') {
    const {rows} = await q.query(LIVE_PHOTOS, [...ids,row.publication_id]);
    if (!rows.length) return null;
    refs = rows[0].sku === null ? [] : rows;
  } else if ((await q.query(LIVE_STORE, ids)).rowCount !== 1) return null;
  const projection = publicProjection(row.projection);
  const {photos,snapshot} = refs ? parsePublicationPhotos(refs)
    : await publicationPhotos(q,row.publication_id,row.tenant_id,row.instance_id);
  const media = projectPublicStoreMedia(projection,snapshot.manifest,row.media_sha256);
  return {row,scopeId,projection,photos,media,mediaSha256:snapshot.sha256};
}

export async function readPublicStorePhotoPage(pool:Pool, rawSlug:string) {
  return isolatedTransaction(pool, async q => {
    await q.query('SET TRANSACTION READ ONLY');
    const publication = await readPublication(q,rawSlug,'photo');
    if (!publication) return null;
    const {row,scopeId,projection,photos,mediaSha256} = publication;
    StoreTemplateSchema.parse(row.template_id);
    return {projection,photos,publicationId:row.publication_id,tenantId:row.tenant_id,instanceId:row.instance_id,scopeId,mediaSha256};
  });
}

/** Shared liveness proof, in the command's own transaction. */
export async function resolvePublicStorePage(q:PoolClient,rawSlug:string,options:AppearanceOptions = {},policiesOptions:PoliciesOptions = {},galleryOptions:GalleryOptions = {},variantsOptions:VariantsOptions = {},categoriesOptions:CategoriesOptions = {}) {
    const publication = await readPublication(q,rawSlug,'page');
    if (!publication) return null;
    const {row,scopeId,projection,photos,media,mediaSha256} = publication;
    const appearance=options.enabled===true?renderAppearance((await publicationAppearance(q,row.publication_id,row.tenant_id,row.instance_id)).document,
      {slug:projection.slug,revision:projection.revision},options.mediaInstalled===true):undefined;
    const policies=policiesOptions.enabled===true?await renderPublicationLegal(q,row.publication_id,row.tenant_id,row.instance_id):undefined;
    const gallery=galleryOptions.enabled===true?await publicationGallery(q,row.publication_id,row.tenant_id,row.instance_id,projection.products,photos):undefined;
    const variants=variantsOptions.enabled===true?await publicationVariants(q,row.publication_id,row.tenant_id,row.instance_id,projection.products):undefined;
    const categories=categoriesOptions.enabled===true?await publicationCategories(q,row.publication_id,row.tenant_id,row.instance_id,projection.products):undefined;
    return { projection, appearance, policies, gallery, variants,categories,storefrontShopId:row.storefront_shop_id, template_id:StoreTemplateSchema.parse(row.template_id), media,
      publicationId:row.publication_id,tenantId:row.tenant_id,instanceId:row.instance_id,scopeId,
      mediaSha256, photos };
}

/** Existing public JSON stays exactly storefront/v1. */
export async function readPublicStore(pool: Pool, rawSlug: string) {
  return (await readPublicStorePage(pool, rawSlug))?.projection ?? null;
}
