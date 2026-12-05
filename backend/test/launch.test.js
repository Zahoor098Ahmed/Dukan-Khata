import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import test from 'node:test';
import { launchConfig, publicHttps } from '../src/runtime-config.js';
import { phoneVerifier } from '../src/phone-verification.js';

const api = process.env.DUKAAN_ACCOUNT_TEST_API;
const code = process.env.DUKAAN_TEST_SMS_CODE;
const testPhone = () => '923' + randomInt(1_000_000_000).toString().padStart(9, '0');
const post = (route, data, token) => fetch(api + route, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
  body: JSON.stringify(data)
});

test('production launch configuration rejects local or unsecured endpoints and missing controls', () => {
  const base = {
    NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(48), MONGODB_URI: 'mongodb://database/dukaan',
    PUBLIC_URL: 'https://api.dukaan.example', TWILIO_VERIFY_SERVICE_SID: 'VA123',
    TWILIO_API_KEY_SID: 'SK123', TWILIO_API_KEY_SECRET: 'test-secret',
    SUPPORT_EMAIL: 'help@dukaan.example', BACKUP_RETENTION_DAYS: '30'
  };
  assert.equal(launchConfig(base).verificationRequired, true);
  for (const url of ['http://api.dukaan.example', 'https://localhost', 'https://127.0.0.1',
    'https://192.168.1.2', 'https://dev.internal', 'https://user:secret@api.dukaan.example']) {
    assert.equal(publicHttps(url), false);
    assert.throws(() => launchConfig({ ...base, PUBLIC_URL: url }), /Production needs/);
  }
  assert.throws(() => launchConfig({ ...base, SUPPORT_EMAIL: '' }), /Production needs/);
  assert.throws(() => launchConfig({ ...base, BACKUP_RETENTION_DAYS: '' }), /Production needs/);
  assert.throws(() => launchConfig({ ...base, TWILIO_API_KEY_SECRET: '' }), /Production needs/);
  assert.equal(launchConfig({ ...base, TEST_SMS_CODE: '348215', BIND_HOST: '127.0.0.1' }).testSms, '');
});

test('SMS provider receives E.164 numbers and only an approved code verifies an account', async () => {
  const calls = [];
  const codes = { '846207': 'approved', '000000': 'pending' };
  const verifier = phoneVerifier({ smsConfigured: true, twilio: { service: 'VA123', key: 'SK123', secret: 'test' } },
    async (url, options) => {
      calls.push([new URL(url).pathname, Object.fromEntries(options.body)]);
      return { ok: true, json: async () => ({ status: codes[options.body.get('Code')] || 'pending' }) };
    });
  const number = '923000012345';
  await verifier.send(number);
  await assert.rejects(verifier.verify(number, '000000'), { message: 'wrongCode' });
  await verifier.verify(number, '846207');
  assert.deepEqual(calls[0], ['/v2/Services/VA123/Verifications', { To: '+' + number, Channel: 'sms' }]);
  assert.deepEqual(calls.at(-1), ['/v2/Services/VA123/VerificationCheck', { To: '+' + number, Code: '846207' }]);
});

test('verified signup, SMS PIN reset and account deletion revoke credentials and shared links', { skip: !api || !code }, async () => {
  const phone = testPhone();
  const pin = '4825';
  const wrong = code === '111111' ? '222222' : '111111';
  const denied = await post('/auth/register', { phone, pin });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error, 'verificationRequired');
  assert.equal((await post('/auth/register', { phone, pin, code })).status, 400);
  assert.equal((await post('/auth/verification/start', { phone })).status, 200);
  assert.equal((await post('/auth/register', { phone, pin, code: wrong })).status, 400);
  const registration = await post('/auth/register', { phone, pin, code });
  assert.equal(registration.status, 200);
  const { token } = await registration.json();
  const customer = randomUUID();
  const added = await fetch(api + '/ledger/customers/' + customer, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ name: 'Test customer' })
  });
  assert.equal(added.status, 204);
  const share = await post('/share/customer/' + customer, { language: 'en' }, token);
  assert.equal(share.status, 200);
  const { url } = await share.json();
  assert.equal((await fetch(url)).status, 200);

  assert.equal((await post('/auth/recover', { phone, pin: '9911', code })).status, 400);
  assert.equal((await post('/auth/verification/start', { phone })).status, 200);
  const recovered = await post('/auth/recover', { phone, pin: '9911', code });
  assert.equal(recovered.status, 200);
  const { token: newToken } = await recovered.json();
  assert.equal((await fetch(api + '/ledger', { headers: { Authorization: 'Bearer ' + token } })).status, 401);
  assert.equal((await post('/auth/login', { phone, pin })).status, 401);
  assert.equal((await post('/account/delete', { pin }, newToken)).status, 401);
  assert.equal((await post('/account/delete', { pin: '9911' }, newToken)).status, 200);
  assert.equal((await post('/account/delete', { pin: '9911' }, newToken)).status, 200);
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(api + '/ledger', { headers: { Authorization: 'Bearer ' + newToken } })).status, 410);
  assert.equal((await post('/auth/login', { phone, pin: '9911' })).status, 401);
});

test('web privacy and deletion flow works without the app', { skip: !api || !code }, async () => {
  const phone = testPhone(), pin = '4825';
  const form = (route, fields) => fetch(api + route, { method: 'POST', body: new URLSearchParams(fields) });
  assert.match(await (await fetch(api + '/privacy')).text(), /Dukaan Khata privacy policy/);
  assert.match(await (await fetch(api + '/account-deletion')).text(), /Delete my account/);
  assert.equal((await post('/auth/verification/start', { phone })).status, 200);
  assert.equal((await post('/auth/register', { phone, pin, code })).status, 200);
  assert.match(await (await form('/account-deletion/code', { phone })).text(), /Code sent/);
  assert.equal((await form('/account-deletion', { phone, pin, code })).status, 400);
  const removed = await form('/account-deletion', { phone, pin, code, confirm: 'yes' });
  assert.equal(removed.status, 200);
  assert.match(await removed.text(), /Account deleted/);
  assert.equal((await post('/auth/login', { phone, pin })).status, 401);
});
