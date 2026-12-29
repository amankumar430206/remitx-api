export const up = async (knex) => {
  // `kind` says which form a draft belongs to. `sent_at` closes a draft whose scheduled or
  // on-behalf payment has been created, so it cannot be saved or sent a second time.
  await knex.schema.alterTable('payment_drafts', (t) => {
    t.string('kind', 20).notNullable().defaultTo('send');
    t.timestamp('sent_at', { useTz: true });
  });
};

export const down = async (knex) => {
  await knex.schema.alterTable('payment_drafts', (t) => {
    t.dropColumn('kind');
    t.dropColumn('sent_at');
  });
};
