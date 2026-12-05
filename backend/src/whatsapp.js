import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { normalizePhone } from './math.js';
import { User, WhatsAppMessage, ReminderConsent } from './models.js';
import { withAccountLock } from './accounts.js';
import { isReminderOptOut } from './whatsapp-reminders.js';

export function validWhatsAppSignature(raw, signature, secret) {
  if (!Buffer.isBuffer(raw) || !/^sha256=[0-9a-f]{64}$/i.test(signature || '')) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}

export function whatsappTexts(payload, businessAccount, phoneId) {
  const texts = [];
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return texts;
  for (const entry of payload.entry) {
    if (entry?.id !== businessAccount || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const value = change?.value;
      if (value?.metadata?.phone_number_id !== phoneId) continue;
      const outgoing = change.field === 'smb_message_echoes';
      const messages = outgoing ? value.message_echoes : change.field === 'messages' ? value.messages : null;
      if (!Array.isArray(messages)) continue;
      for (const message of messages) {
        const peer = outgoing ? message?.to : message?.from;
        const body = message?.text?.body;
        const date = new Date(Number(message?.timestamp) * 1000);
        if (message?.type !== 'text' || typeof body !== 'string' || !body || typeof peer !== 'string' ||
          !/^\d{7,15}$/.test(peer) || typeof message.id !== 'string' || !message.id ||
          message.id.length > 512 || !Number.isFinite(date.getTime()) || date.getTime() <= 0) continue;
        texts.push({ messageId: message.id, peer, body: body.slice(0, 4096), date, outgoing });
      }
    }
  }
  return texts;
}

export function mountWhatsAppWebhook(app, env, verificationRequired, bot) {
  const { WHATSAPP_APP_SECRET: secret, WHATSAPP_VERIFY_TOKEN: verifyToken,
    WHATSAPP_BUSINESS_ACCOUNT_ID: businessAccount, WHATSAPP_PHONE_NUMBER_ID: phoneId,
    WHATSAPP_SHOP_PHONE: shopPhone } = env;
  const phone = normalizePhone(shopPhone || '');
  const enabled = Boolean(secret && verifyToken && /^\d+$/.test(businessAccount || '') &&
    /^\d+$/.test(phoneId || '') && /^923\d{9}$/.test(phone));
  const route = '/webhooks/whatsapp';
  const shopFilter = { phone, deletionRequestedAt: null,
    ...(verificationRequired && { phoneVerifiedAt: { $type: 'date' } }) };
  app.get(route, (req, res) => {
    if (!enabled && !bot?.configured) return res.sendStatus(404);
    const challenge = req.query['hub.challenge'];
    if (req.query['hub.mode'] !== 'subscribe' || req.query['hub.verify_token'] !== verifyToken ||
      typeof challenge !== 'string' || !/^\d+$/.test(challenge)) return res.sendStatus(403);
    res.type('text/plain').send(challenge);
  });
  app.post(route, express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
    if (!enabled && !bot?.configured) return res.sendStatus(404);
    if (!validWhatsAppSignature(req.body, req.get('X-Hub-Signature-256'), secret)) return res.sendStatus(401);
    let payload;
    try { payload = JSON.parse(req.body.toString('utf8')); }
    catch { return res.sendStatus(400); }
    if (bot?.configured) {
      for (const text of whatsappTexts(payload, bot.businessAccount, bot.phoneId)) await bot.receive(text);
    }
    const texts = enabled ? whatsappTexts(payload, businessAccount, phoneId) : [];
    if (!texts.length) return res.sendStatus(200);
    const shop = await User.findOne(shopFilter).select('_id').lean();
    if (!shop) return res.sendStatus(503);
    await withAccountLock(shop._id, async () => {
      if (!await User.exists({ _id: shop._id, ...shopFilter })) return;
      const messages = [...new Map(texts.map(message => [message.messageId, message])).values()];
      for (const message of messages) {
        const filter = { owner: shop._id, businessAccount, phoneId, messageId: message.messageId };
        try {
          if (!message.outgoing && isReminderOptOut(message.body)) {
            await ReminderConsent.updateOne({ owner: shop._id, phone: message.peer,
              enabled: true, updatedAt: { $lte: new Date(+message.date + 999) } }, { $set: { enabled: false } });
          }
          await WhatsAppMessage.updateOne(filter, { $setOnInsert: message }, { upsert: true });
        } catch (error) {
          if (error.code !== 11000 || !await WhatsAppMessage.exists(filter)) throw error;
        }
      }
    });
    res.sendStatus(200);
  });
  return async (req, res) => {
    const connected = enabled && Boolean(await User.exists({ _id: req.owner, ...shopFilter }));
    const messages = connected ? await WhatsAppMessage.find({ owner: req.owner, businessAccount, phoneId })
      .sort({ date: -1, _id: -1 }).limit(100).select('peer body date outgoing').lean() : [];
    res.json({ connected, messages });
  };
}
