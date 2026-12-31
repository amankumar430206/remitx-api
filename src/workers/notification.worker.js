import { Worker } from 'bullmq';
import { createHmac } from 'crypto';
import { config } from '../config/index.js';
import { logger } from '../shared/utils/logger.js';
import { sendMail } from '../shared/utils/mailer.js';
import { publishSseEvent } from '../config/sse.js';
import db from '../config/database.js';
import * as repo from '../modules/notifications/notifications.repository.js';

const connection = { url: config.redisUrl };

// ─── Event config ─────────────────────────────────────────────────────────────

const EVENTS = {
  'payment.approval_required': { channels: ['email', 'inapp'], roles: ['checker'],      title: 'Payment Awaiting Approval' },
  'payment.first_approval':    { channels: ['email', 'inapp'], roles: ['checker', 'client_admin', 'maker'], title: 'Second Approval Needed' },
  'payment.approved':          { channels: ['email', 'inapp'], roles: ['maker'],         title: 'Payment Approved' },
  'payment.rejected':          { channels: ['email', 'inapp', 'sms'], roles: ['maker'], title: 'Payment Rejected' },
  'payment.completed':         { channels: ['email', 'inapp', 'sms'], roles: ['maker', 'client_admin'], title: 'Payment Completed' },
  'payment.failed':            { channels: ['email', 'inapp', 'sms'], roles: ['maker', 'client_admin'], title: 'Payment Failed' },
  'payment.manual_pending':    { channels: ['email', 'inapp'], roles: ['super_admin'],   title: 'Payment Pending Manual Review' },
  'payment.compliance_flagged':          { channels: ['email', 'inapp'], roles: ['super_admin'],   title: 'Payment Flagged for Compliance' },
  'scheduled_payment.insufficient_funds':{ channels: ['email', 'inapp'], roles: ['self'],           title: 'Scheduled Payment — Insufficient Funds' },
  'account_request.submitted':           { channels: ['email', 'inapp'], roles: ['super_admin'],   title: 'Account Payment to Verify' },
  'account_request.approved':            { channels: ['email', 'inapp'], roles: ['self'],           title: 'Account Opened' },
  'account_request.rejected':            { channels: ['email', 'inapp'], roles: ['self'],           title: 'Account Payment Rejected' },
  'kyc.submitted':                       { channels: ['email', 'inapp'], roles: ['super_admin', 'client_admin'], title: 'New KYC Application' },
  'kyc.approved':              { channels: ['email', 'inapp'], roles: ['self'],           title: 'KYC Approved' },
  'kyc.rejected':              { channels: ['email', 'inapp', 'sms'], roles: ['self'],   title: 'KYC Rejected' },
};

const buildBody = (eventType, payload) => {
  const ref = payload.reference || payload.paymentId || '';
  switch (eventType) {
    case 'payment.approval_required': return `Payment ${ref} requires your approval.`;
    case 'payment.first_approval':    return `Payment ${ref} has its first approval and is waiting for a second approver.`;
    case 'payment.approved':          return `Your payment ${ref} has been approved and is being processed.`;
    case 'payment.rejected':          return `Your payment ${ref} was rejected. ${payload.reason ? `Reason: ${payload.reason}` : ''}`;
    case 'payment.completed':         return `Your payment ${ref} has been completed successfully.`;
    case 'payment.failed':            return `Your payment ${ref} has failed. Please contact support.`;
    case 'payment.manual_pending':    return `Payment ${ref} has been dispatched to the manual processing queue.`;
    case 'payment.compliance_flagged':return `Payment ${ref} has been flagged for compliance review.`;
    case 'scheduled_payment.insufficient_funds': {
      const days = payload.daysRemaining;
      const amt  = payload.amount ? `${parseFloat(payload.amount).toFixed(2)} ${payload.currency}` : 'your scheduled payment';
      return `Your scheduled payment of ${amt} is due in ${days} day${days !== 1 ? 's' : ''} but your account balance is insufficient. Please fund your account or cancel the payment.`;
    }
    case 'account_request.submitted': return `A payment receipt for account request ${ref} is waiting to be verified.`;
    case 'account_request.approved':  return `Your payment was confirmed and your ${payload.currency} account is open.`;
    case 'account_request.rejected':  return `Your payment for account request ${ref} could not be confirmed. ${payload.reason ? `Reason: ${payload.reason}` : ''}`;
    case 'kyc.submitted':             return 'A new KYC application has been submitted and requires review.';
    case 'kyc.approved':              return 'Your identity verification has been approved. You can now send payments.';
    case 'kyc.rejected':              return `Your identity verification was rejected. ${payload.reason ? `Reason: ${payload.reason}` : 'Please resubmit your documents.'}`;
    default:                          return eventType;
  }
};

// ─── User resolution ─────────────────────────────────────────────────────────

// Super admins belong to the platform workspace and look after every client, so they are
// found there whichever workspace the event came from.
const platformAdmins = () => db('users as u')
  .join('tenants as t', 't.id', 'u.tenant_id')
  .where({ 't.slug': 'default', 'u.role': 'super_admin', 'u.status': 'active' })
  .select('u.id', 'u.tenant_id');

// Each recipient keeps their own workspace: their notification list is scoped to it
const resolveTargetUsers = async (roles, payload, tenantId) => {
  const targets = new Map();
  const add = (id, workspace = tenantId) => targets.set(id, workspace);

  for (const role of roles) {
    if (role === 'self') {
      if (payload.userId) add(payload.userId);
    } else if (role === 'maker') {
      if (payload.paymentId) {
        const payment = await db('payments').where({ id: payload.paymentId, tenant_id: tenantId }).first();
        if (payment) add(payment.user_id);
      }
    } else if (role === 'super_admin') {
      (await platformAdmins()).forEach((u) => add(u.id, u.tenant_id));
    } else {
      const users = await db('users').where({ tenant_id: tenantId, role, status: 'active' }).select('id');
      users.forEach((u) => add(u.id));
    }
  }

  // Nobody is told about their own approval
  targets.delete(payload.actorId);
  return [...targets].map(([userId, userTenantId]) => ({ userId, userTenantId }));
};

// ─── Email ────────────────────────────────────────────────────────────────────

const sendEmail = async (toEmail, subject, text) => {
  try {
    await sendMail({ to: toEmail, subject, text });
  } catch (err) {
    logger.warn({ err: err.message, to: toEmail }, 'Email send failed — skipping');
  }
};

// ─── SMS stub ─────────────────────────────────────────────────────────────────

const sendSms = (phone, body) => {
  if (!phone) return;
  logger.info({ phone, body }, '[SMS stub] would send SMS');
  // Production: Twilio client.messages.create({ to: phone, from: config.twilioFrom, body })
};

// ─── Outbound webhook ─────────────────────────────────────────────────────────

const deliverWebhook = async (tenantId, eventType, payload, notificationId) => {
  const theme = await db('tenant_theme_configs').where({ tenant_id: tenantId }).first();
  if (!theme || !theme.webhook_enabled || !theme.webhook_url) return;

  const body = JSON.stringify({ event: eventType, payload, timestamp: new Date().toISOString() });
  const sig = createHmac('sha256', theme.webhook_secret || '').update(body).digest('hex');

  try {
    const res = await fetch(theme.webhook_url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RemitX-Signature': `sha256=${sig}`,
        'X-RemitX-Event': eventType,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) throw new Error(`Webhook responded ${res.status}`);
    logger.info({ tenantId, eventType, status: res.status }, 'Webhook delivered');
  } catch (err) {
    if (notificationId) await repo.incrementAttemptCount(notificationId);
    logger.warn({ tenantId, eventType, err: err.message }, 'Webhook delivery failed');
  }
};

// ─── Core processor ──────────────────────────────────────────────────────────

export const processNotification = async (eventType, payload, tenantId) => {
  const eventCfg = EVENTS[eventType];
  if (!eventCfg) {
    logger.warn({ eventType }, 'Unknown notification event — skipping');
    return;
  }

  const { channels, roles, title } = eventCfg;
  const body = buildBody(eventType, payload);

  // Enrich payload with payment reference if present
  if (payload.paymentId && !payload.reference) {
    const payment = await db('payments').where({ id: payload.paymentId, tenant_id: tenantId }).first();
    if (payment) payload.reference = payment.reference;
  }

  const targets = await resolveTargetUsers(roles, payload, tenantId);

  for (const { userId, userTenantId } of targets) {
    const user = await db('users').where({ id: userId, tenant_id: userTenantId }).first();
    if (!user) continue;

    let notification = null;

    if (channels.includes('inapp')) {
      notification = await repo.create({
        tenant_id: userTenantId,
        user_id: userId,
        type: eventType,
        title,
        body,
        metadata: JSON.stringify(payload),
      });

      // Push via SSE
      await publishSseEvent(`notif:user:${userId}`, {
        type: 'notification.new',
        notification: { id: notification.id, type: eventType, title, body, createdAt: notification.created_at },
      }).catch(() => {});
    }

    if (channels.includes('email') && user.email) {
      await sendEmail(user.email, title, body);
    }

    if (channels.includes('sms')) {
      sendSms(user.phone || null, body);
    }
  }

  // Also publish a tenant-wide SSE event for dashboards. Everyone in the tenant receives it,
  // so it names what changed and carries no detail of whose record or why.
  await publishSseEvent(`notif:tenant:${tenantId}`, {
    type: 'payment.status_changed',
    eventType,
  }).catch(() => {});

  // Outbound webhook (fire-and-forget retry handled by BullMQ)
  await deliverWebhook(tenantId, eventType, payload, null);
};

// ─── Worker ───────────────────────────────────────────────────────────────────

const processJob = async (job) => {
  const { name, data } = job;
  const tenantId = data.tenantId;
  if (!tenantId) {
    logger.warn({ jobName: name }, 'Notification job missing tenantId — skipping');
    return;
  }
  await processNotification(name, { ...data }, tenantId);
};

export const notificationWorker = new Worker(
  'notification-queue',
  processJob,
  { connection, autorun: false, attempts: 5, backoff: { type: 'exponential', delay: 1000 } },
);

notificationWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, jobName: job?.name, err: err.message }, 'Notification job failed');
});
