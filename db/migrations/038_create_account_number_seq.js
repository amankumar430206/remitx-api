export const up = async (knex) => {
  await knex.raw('CREATE SEQUENCE IF NOT EXISTS account_number_seq START 1');
};

export const down = async (knex) => {
  await knex.raw('DROP SEQUENCE IF EXISTS account_number_seq');
};
