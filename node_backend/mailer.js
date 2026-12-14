const nodemailer = require('nodemailer');

function getSmtpConfig() {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const password = process.env.SMTP_PASS || '';
  return {
    host,
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || '',
    pass: host.toLowerCase() === 'smtp.gmail.com' ? password.replace(/\s+/g, '') : password,
    from: process.env.SMTP_FROM || process.env.SMTP_USER || '',
    useTls: String(process.env.SMTP_TLS || 'true').toLowerCase() !== 'false',
  };
}

function validateSmtpConfig(config) {
  const host = String(config.host || '').toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(host);
  if (!host || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw Object.assign(new Error('Invalid SMTP host or port configuration.'), { code: 'SMTP_CONFIG_INVALID' });
  }
  if (!config.user || !config.pass) {
    throw Object.assign(
      new Error('SMTP credentials not configured in .env (SMTP_USER / SMTP_PASS).'),
      { code: 'SMTP_NOT_CONFIGURED' }
    );
  }
  if (!config.useTls && !isLoopback) {
    throw Object.assign(
      new Error('TLS is required when connecting to a non-local SMTP server.'),
      { code: 'SMTP_TLS_REQUIRED' }
    );
  }
  if (/[\r\n<>]/.test(String(config.user)) || /[\r\n]/.test(String(config.from || config.user))) {
    throw Object.assign(new Error('Invalid SMTP sender configuration.'), { code: 'SMTP_CONFIG_INVALID' });
  }
}

function createTransport(config) {
  const secure = config.port === 465;
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure,
    requireTLS: Boolean(config.useTls && !secure),
    auth: { user: config.user, pass: config.pass },
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 15000,
  });
}

async function sendSmtpEmail({ to, subject, text, html }, overrideConfig = null) {
  const config = overrideConfig || getSmtpConfig();
  validateSmtpConfig(config);

  const recipient = String(to || '').trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient)) {
    throw Object.assign(new Error('A valid recipient email address is required.'), { code: 'SMTP_RECIPIENT_INVALID' });
  }

  const transporter = createTransport(config);
  try {
    const result = await transporter.sendMail({
      from: config.from || config.user,
      to: recipient,
      subject: String(subject || '').replace(/[\r\n]+/g, ' '),
      text: text || '',
      html: html || text || '',
    });
    const acceptedRecipient = (result.accepted || []).some(
      (accepted) => String(accepted).toLowerCase() === recipient.toLowerCase()
    );
    if (!acceptedRecipient) {
      throw Object.assign(new Error('SMTP server did not accept the recipient.'), {
        code: 'SMTP_RECIPIENT_REJECTED',
      });
    }
    return { ok: true, messageId: result.messageId };
  } catch (err) {
    if (err.code === 'EENVELOPE' || (err.rejected || []).some(
      (rejected) => String(rejected).toLowerCase() === recipient.toLowerCase()
    )) {
      throw Object.assign(new Error('SMTP server did not accept the recipient.'), {
        code: 'SMTP_RECIPIENT_REJECTED',
      });
    }
    throw err;
  } finally {
    transporter.close();
  }
}

module.exports = { getSmtpConfig, sendSmtpEmail };
