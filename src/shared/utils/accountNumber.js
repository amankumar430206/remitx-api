import db from '../../config/database.js';

/**
 * Next platform account number: ACC- followed by a 10-digit running counter
 * (ACC-0000000001, ACC-0000000002, …). Backed by a Postgres sequence, so
 * concurrent requests never get the same number. A failed insert leaves a gap.
 */
export const nextAccountNumber = async (conn = db) => {
  const { rows } = await conn.raw("SELECT nextval('account_number_seq') AS n");
  return `ACC-${String(rows[0].n).padStart(10, '0')}`;
};
