import nodemailer from 'nodemailer';
import { config } from '../../config/index.js';
import { logger } from './logger.js';

let transporter = null;

const getTransporter = async () => {
  if (transporter) return transporter;

  if (config.smtpHost) {
    transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpPort === 465,
      auth: { user: config.smtpUser, pass: config.smtpPass },
    });
  } else {
    // Dev fallback: Ethereal test account (emails viewable at ethereal.email)
    const testAccount = await nodemailer.createTestAccount();
    transporter = nodemailer.createTransport({
      host: 'smtp.ethereal.email',
      port: 587,
      auth: { user: testAccount.user, pass: testAccount.pass },
    });
    logger.info({ user: testAccount.user }, 'Using Ethereal test email account');
  }

  return transporter;
};

// Throws when the message cannot be handed to the mail server
export const sendMail = async ({ to, subject, text }) => {
  const t = await getTransporter();
  const info = await t.sendMail({ from: config.smtpFrom, to, subject, text });
  if (nodemailer.getTestMessageUrl(info)) {
    logger.info({ url: nodemailer.getTestMessageUrl(info) }, 'Email preview');
  }
};
