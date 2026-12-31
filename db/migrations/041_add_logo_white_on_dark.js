// Whether the logo is drawn solid white on dark surfaces. Null means inherited.
export const up = async (knex) => {
  await knex.schema.alterTable('tenant_theme_configs', (t) => {
    t.boolean('logo_white_on_dark');
  });
};

export const down = async (knex) => {
  await knex.schema.alterTable('tenant_theme_configs', (t) => {
    t.dropColumn('logo_white_on_dark');
  });
};
