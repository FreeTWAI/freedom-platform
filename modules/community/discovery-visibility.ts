export function publicMemberSql(alias:'u'|'leader',community:'e.community_id'|'x.community_id'|'c.community_id') {
  return `${alias}.community_id=${community} AND ${alias}.active AND
    (NOT ${alias}.onboarding_required OR ${alias}.onboarding_completed_at IS NOT NULL)
    AND NOT is_verification_test_account(${alias}.user_id)`;
}

export const discoveryAuthorSql=publicMemberSql('u','e.community_id');
export const discoveryEventSql=`e.state='published' AND e.visibility='open' AND ${discoveryAuthorSql}`;
