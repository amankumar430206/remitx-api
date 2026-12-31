// Uploading a document used to leave the user's own KYC status behind the application's.
export const up = async (knex) => {
  await knex.raw(`
    UPDATE users u SET kyc_status = 'submitted', updated_at = now()
    FROM kyc_applications k
    WHERE k.user_id = u.id AND k.tenant_id = u.tenant_id
      AND k.status = 'submitted' AND u.kyc_status IN ('pending', 'not_started', 'rejected')
  `);
};

// The earlier values were wrong, so there is nothing to restore
export const down = async () => {};
