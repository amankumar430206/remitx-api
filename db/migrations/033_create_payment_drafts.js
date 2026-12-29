export const up = async (knex) => {
  // An unfinished "send payment" form. The id is chosen by the client and is reused as the
  // Idempotency-Key on submit, so one draft can never turn into two payments.
  await knex.schema.createTable('payment_drafts', (t) => {
    t.uuid('id').primary();
    t.uuid('tenant_id').notNullable().references('id').inTable('tenants').onDelete('CASCADE');
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.smallint('step').notNullable().defaultTo(1);
    t.jsonb('data').notNullable();
    t.timestamps(true, true);

    t.index(['tenant_id', 'user_id', 'updated_at']);
  });
};

export const down = async (knex) => {
  await knex.schema.dropTable('payment_drafts');
};
