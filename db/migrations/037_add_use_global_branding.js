// True: show the global branding and keep the client's saved values unused.
// Null: not chosen, so a client with nothing of its own follows global anyway.
export const up = async (knex) => {
  await knex.schema.alterTable('tenant_theme_configs', (t) => {
    t.boolean('use_global_branding');
  });
};

export const down = async (knex) => {
  await knex.schema.alterTable('tenant_theme_configs', (t) => {
    t.dropColumn('use_global_branding');
  });
};
