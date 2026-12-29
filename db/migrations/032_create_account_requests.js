export const up = async (knex) => {
  // Where a tenant's users pay account fees, one bank account per currency
  await knex.schema.createTable('collection_accounts', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('tenant_id').notNullable().references('id').inTable('tenants').onDelete('CASCADE');
    t.string('currency', 3).notNullable();
    t.string('account_name', 128).notNullable();
    t.string('bank_name', 128).notNullable();
    t.string('account_number', 64).notNullable();
    t.string('routing_code', 64).nullable();
    t.text('instructions').nullable();
    t.timestamps(true, true);

    t.unique(['tenant_id', 'currency']);
  });

  await knex.schema.createTable('account_requests', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('tenant_id').notNullable().references('id').inTable('tenants').onDelete('RESTRICT');
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.string('currency', 3).notNullable();
    t.string('label', 128).nullable();
    t.string('reference', 32).notNullable().unique();
    t.decimal('activation_fee', 24, 8).notNullable();
    t.decimal('iban_fee', 24, 8).notNullable();
    t.decimal('total_fee', 24, 8).notNullable();
    // Snapshot of the bank details the user was told to pay
    t.jsonb('bank_details').notNullable();
    t.string('status', 32).notNullable().defaultTo('awaiting_payment');
    t.string('receipt_stored_as', 128).nullable();
    t.string('receipt_filename', 255).nullable();
    t.string('receipt_mimetype', 64).nullable();
    t.timestamp('submitted_at', { useTz: true }).nullable();
    t.uuid('reviewed_by').nullable().references('id').inTable('users').onDelete('SET NULL');
    t.timestamp('reviewed_at', { useTz: true }).nullable();
    t.text('review_note').nullable();
    t.uuid('account_id').nullable().references('id').inTable('accounts').onDelete('RESTRICT');
    t.timestamps(true, true);

    t.index(['tenant_id', 'user_id']);
    t.index(['tenant_id', 'status']);
  });

  // One open request per user and currency
  await knex.raw(`
    CREATE UNIQUE INDEX account_requests_one_open
      ON account_requests (tenant_id, user_id, currency)
      WHERE status NOT IN ('approved', 'cancelled')
  `);
};

export const down = async (knex) => {
  await knex.schema.dropTable('account_requests');
  await knex.schema.dropTable('collection_accounts');
};
