// Set on the platform's row only: the client whose branding is the global branding.
export const up = async (knex) => {
  await knex.schema.alterTable('tenant_theme_configs', (t) => {
    t.uuid('global_source_tenant_id').references('id').inTable('tenants').onDelete('SET NULL');
  });
};

export const down = async (knex) => {
  await knex.schema.alterTable('tenant_theme_configs', (t) => {
    t.dropColumn('global_source_tenant_id');
  });
};
