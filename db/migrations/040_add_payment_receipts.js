// Optional supporting document the sender attaches to a payment
export const up = async (knex) => {
  await knex.schema.alterTable('payments', (t) => {
    t.string('receipt_stored_as', 64);
    t.string('receipt_filename', 255);
    t.string('receipt_mimetype', 64);
  });
};

export const down = async (knex) => {
  await knex.schema.alterTable('payments', (t) => {
    t.dropColumns('receipt_stored_as', 'receipt_filename', 'receipt_mimetype');
  });
};
