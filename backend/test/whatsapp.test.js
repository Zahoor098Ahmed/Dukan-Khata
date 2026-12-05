import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { validWhatsAppSignature, whatsappTexts } from '../src/whatsapp.js';
import { isReminderOptOut, remindersConfig, reminderSlot, reminderTemplate } from '../src/whatsapp-reminders.js';
import { parseBotCommand } from '../src/whatsapp-bot.js';

test('the shop bot recognizes bounded ledger amounts and requires an explicit save code', () => {
  assert.deepEqual(parseBotCommand('udhaAR Ali Khan | ۲٬۵۰۰'), {
    verb: 'UDHAAR', type: 'credit_given', group: 'customers', amount: 2500, target: 'Ali Khan'
  });
  assert.deepEqual(parseBotCommand('save ۱۲۳۴۵۶'), { verb: 'SAVE', code: '123456' });
  assert.equal(parseBotCommand('SAVE'), null);
  assert.equal(parseBotCommand('SALE 1.50'), null);
  assert.equal(parseBotCommand('SALE 1000000000'), null);
  assert.equal(parseBotCommand('DELETE Ali'), null);
});

test('weekly reminders use Pakistan time and require explicit server configuration', () => {
  assert.equal(reminderSlot(new Date('2026-12-04T13:05:00Z'), 5, 18), '2026-12-04');
  assert.equal(reminderSlot(new Date('2026-12-04T12:59:59Z'), 5, 18), null);
  assert.equal(reminderSlot(new Date('2026-12-05T13:05:00Z'), 5, 18), null);
  assert.equal(remindersConfig({ WHATSAPP_REMINDERS_ENABLED: 'true' }).enabled, false);
  assert.equal(isReminderOptOut('  STOP '), true);
  assert.equal(isReminderOptOut('بند کریں'), true);
  assert.equal(isReminderOptOut('Please stop by'), false);
  const { template } = reminderTemplate({ template: 'shop_purchase', language: 'ur' }, '923001234567', 'Ali\nKhan', 300);
  assert.deepEqual(template.components[0].parameters.map(parameter => parameter.text), ['Ali Khan', 'Rs 300']);
});

test('webhook signature authenticates the exact raw request body', () => {
  const raw = Buffer.from('{"object":"whatsapp_business_account"}');
  const signature = 'sha256=' + createHmac('sha256', 'app-secret').update(raw).digest('hex');
  assert.equal(validWhatsAppSignature(raw, signature, 'app-secret'), true);
  assert.equal(validWhatsAppSignature(Buffer.concat([raw, Buffer.from(' ')]), signature, 'app-secret'), false);
  assert.equal(validWhatsAppSignature(raw, 'sha256=aa', 'app-secret'), false);
});

test('extracts incoming text and outgoing Coexistence echoes from the configured business only', () => {
  const sender = '923001234567';
  const message = { id: 'wamid.reply', from: sender, timestamp: '1760000000', type: 'text',
    text: { body: 'Kal de dunga' } };
  const change = (field, value, phoneId = '123') => ({ field,
    value: { metadata: { phone_number_id: phoneId }, ...value } });
  const payload = { object: 'whatsapp_business_account', entry: [
    { id: '555', changes: [
      change('messages', { messages: [message, { ...message, id: 'image', type: 'image' }] }),
      change('messages', { statuses: [{ id: 'delivery' }] }),
      change('smb_message_echoes', { message_echoes: [
        { ...message, id: 'wamid.echo', to: sender, from: '923009876543', text: { body: 'Theek hai' } }
      ] }),
      change('messages', { messages: [{ ...message, id: 'other-number' }] }, '456')
    ] },
    { id: '666', changes: [change('messages', { messages: [{ ...message, id: 'other-business' }] })] }
  ] };
  const date = new Date(1760000000000);
  assert.deepEqual(whatsappTexts(payload, '555', '123'), [
    { messageId: 'wamid.reply', peer: sender, body: 'Kal de dunga', date, outgoing: false },
    { messageId: 'wamid.echo', peer: sender, body: 'Theek hai', date, outgoing: true }
  ]);
});
