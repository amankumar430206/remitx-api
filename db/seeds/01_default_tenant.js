export const seed = async (knex) => {
  const existing = await knex('tenants').where({ slug: 'default' }).first();
  if (existing) return;

  const [tenant] = await knex('tenants')
    .insert({ slug: 'default', name: 'Horizon Payments', status: 'active' })
    .returning('*');

  await knex('tenant_theme_configs').insert({
    tenant_id: tenant.id,
    primary_color: '#1a56db',
    secondary_color: '#7e3af2',
    company_name: 'Horizon Payments',
    font_family: 'Inter',
    webhook_enabled: false,
  });

  console.log(`[seed] Default tenant created: ${tenant.id}`);
};
