export const up = async (knex) => {
  await knex.schema.alterTable('tenants', (t) => {
    // Code used in a client's login and signup links. Null means the workspace ID.
    t.string('brand_code', 64).unique();
    // Set on workspaces created through a client's signup link. One level only.
    t.uuid('parent_tenant_id').references('id').inTable('tenants').onDelete('RESTRICT').index();
    t.boolean('allow_linked_signup').notNullable().defaultTo(false);
    // Domains or IP addresses that show this client's branding without a code
    t.specificType('brand_hosts', 'text[]').notNullable().defaultTo('{}');
  });

  // Creating a workspace used to save the default look on it, which would now
  // override the global branding. Clear only rows that were never edited.
  await knex.raw(`
    UPDATE tenant_theme_configs c
       SET primary_color = NULL, secondary_color = NULL, font_family = NULL,
           company_name = CASE WHEN c.company_name IN ('RemitX', t.name) THEN NULL ELSE c.company_name END
      FROM tenants t
     WHERE t.id = c.tenant_id AND t.slug <> 'remitx'
       AND c.primary_color = '#1a56db' AND c.secondary_color = '#7e3af2'
       AND c.font_family = 'Inter' AND c.logo_url IS NULL
  `);
};

export const down = async (knex) => {
  await knex.schema.alterTable('tenants', (t) => {
    t.dropColumn('brand_hosts');
    t.dropColumn('allow_linked_signup');
    t.dropColumn('parent_tenant_id');
    t.dropColumn('brand_code');
  });
};
