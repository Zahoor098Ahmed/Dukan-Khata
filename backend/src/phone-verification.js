export const failed = (status, message) => Object.assign(new Error(message), { status });

export function phoneVerifier(config, request = fetch) {
  const issued = new Map(); // In-process verification codes for localhost tests only.
  async function provider(path, fields) {
    const { service, key, secret } = config.twilio;
    const response = await request('https://verify.twilio.com/v2/Services/' + encodeURIComponent(service) + '/' + path, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(key + ':' + secret).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(8000)
    }).catch(() => { throw failed(503, 'verificationUnavailable'); });
    if (response.status === 429) throw failed(429, 'tryLater');
    if (path === 'VerificationCheck' && [400, 404].includes(response.status)) throw failed(400, 'wrongCode');
    if (!response.ok) throw failed(503, 'verificationUnavailable');
    return response.json();
  }
  return {
    async send(phone) {
      if (config.testSms) {
        issued.set(phone, Date.now() + 10 * 60000);
      } else if (config.smsConfigured) {
        await provider('Verifications', { To: '+' + phone, Channel: 'sms' });
      } else {
        throw failed(503, 'verificationUnavailable');
      }
    },
    async verify(phone, code) {
      if (!code) throw failed(403, 'verificationRequired');
      if (config.testSms) {
        if (issued.get(phone) > Date.now() && code === config.testSms) {
          issued.delete(phone);
          return;
        }
      } else if (config.smsConfigured) {
        if ((await provider('VerificationCheck', { To: '+' + phone, Code: code })).status === 'approved') return;
      } else {
        throw failed(503, 'verificationUnavailable');
      }
      throw failed(400, 'wrongCode');
    }
  };
}
