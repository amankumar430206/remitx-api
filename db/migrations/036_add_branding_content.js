// Text and links shown on a brand's signed-out pages. Null means inherited.
export const up = async (knex) => {
  await knex.schema.alterTable('tenant_theme_configs', (t) => {
    t.string('login_headline', 80);
    t.string('login_message', 240);
    t.specificType('login_highlights', 'text[]');
    t.string('support_email', 254);
    t.text('terms_url');
    t.text('privacy_url');
  });
};

export const down = async (knex) => {
  await knex.schema.alterTable('tenant_theme_configs', (t) => {
    t.dropColumns('login_headline', 'login_message', 'login_highlights', 'support_email', 'terms_url', 'privacy_url');
  });
};
