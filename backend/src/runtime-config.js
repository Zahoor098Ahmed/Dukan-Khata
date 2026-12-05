export function publicHttps(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password &&
      host.includes('.') && !/^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.)/.test(host) &&
      !/\.(?:local|test|internal)$/.test(host);
  } catch {
    return false;
  }
}

export function launchConfig(env) {
  const production = env.NODE_ENV === 'production';
  const twilio = {
    service: env.TWILIO_VERIFY_SERVICE_SID, key: env.TWILIO_API_KEY_SID, secret: env.TWILIO_API_KEY_SECRET
  };
  const smsConfigured = Object.values(twilio).every(Boolean);
  const testSms = env.NODE_ENV === 'test' && env.BIND_HOST === '127.0.0.1' ? env.TEST_SMS_CODE : '';
  const retention = Number(env.BACKUP_RETENTION_DAYS);
  if (!env.MONGODB_URI || !env.JWT_SECRET || env.JWT_SECRET.length < 32 || !env.PUBLIC_URL ||
      !['http:', 'https:'].includes(new URL(env.PUBLIC_URL).protocol)) {
    throw new Error('Set MONGODB_URI, JWT_SECRET (32+ characters) and PUBLIC_URL');
  }
  if (production && (!publicHttps(env.PUBLIC_URL) || !smsConfigured || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.SUPPORT_EMAIL || '') ||
      !Number.isInteger(retention) || retention < 1 ||
      /^replace_|example|change.?me/i.test(env.JWT_SECRET))) {
    throw new Error('Production needs public HTTPS, a random JWT secret, Twilio Verify credentials, SUPPORT_EMAIL and backup retention');
  }
  return {
    production, twilio, smsConfigured, testSms, verificationRequired: production || smsConfigured || Boolean(testSms),
    port: env.PORT || 4000, host: env.BIND_HOST || '0.0.0.0', publicUrl: env.PUBLIC_URL.replace(/\/$/, ''),
    supportEmail: env.SUPPORT_EMAIL || '', backupRetentionDays: Number.isInteger(retention) && retention > 0 ? retention : null
  };
}
