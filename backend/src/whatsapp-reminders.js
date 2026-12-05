import { z } from 'zod';
import { Customer, ReminderConsent, ReminderDelivery, Transaction, User } from './models.js';
import { normalizePhone, money } from './math.js';
import { withAccountLock } from './accounts.js';

export function reminderSlot(now, weekday, hour) {
  const local = new Date(+now + 5 * 3600_000);
  return local.getUTCDay() === weekday && local.getUTCHours() === hour
    ? local.toISOString().slice(0, 10) : null;
}

function reminderWeek(slot) {
  const date = new Date(slot + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

export function isReminderOptOut(text) {
  return ['stop', 'unsubscribe', 'بند', 'بند کریں'].includes(text.trim().toLowerCase());
}

export function remindersConfig(env) {
  const phone = normalizePhone(env.WHATSAPP_SHOP_PHONE || '');
  const phoneId = env.WHATSAPP_PHONE_NUMBER_ID || '';
  const token = env.WHATSAPP_ACCESS_TOKEN;
  const template = env.WHATSAPP_REMINDER_TEMPLATE || '';
  const language = env.WHATSAPP_REMINDER_LANGUAGE || 'ur';
  const version = env.WHATSAPP_GRAPH_VERSION || '';
  const weekday = Number(env.WHATSAPP_REMINDER_WEEKDAY || 5);
  const hour = Number(env.WHATSAPP_REMINDER_HOUR || 18);
  const configured = Boolean(env.WHATSAPP_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN && token &&
    /^\d+$/.test(phoneId) && /^\d+$/.test(env.WHATSAPP_BUSINESS_ACCOUNT_ID || '') && /^923\d{9}$/.test(phone) &&
    /^[a-z0-9_]+$/.test(template) && /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) &&
    /^v\d+\.\d+$/.test(version) && Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 &&
    Number.isInteger(hour) && hour >= 0 && hour <= 23);
  return { phone, phoneId, token, template, language, version, weekday, hour,
    enabled: env.WHATSAPP_REMINDERS_ENABLED === 'true' && configured };
}

export function reminderTemplate(config, phone, name, balance) {
  return { messaging_product: 'whatsapp', to: phone, type: 'template',
    template: { name: config.template, language: { code: config.language }, components: [{
      type: 'body', parameters: [{ type: 'text', text: name.replace(/\s+/g, ' ').trim() },
        { type: 'text', text: money(balance) }]
    }] } };
}

export function mountWhatsAppReminders(app, env, accountWrite, verificationRequired, {
  now = () => new Date(), request = fetch
} = {}) {
  const config = remindersConfig(env);
  const shopFilter = { phone: config.phone, deletionRequestedAt: null,
    ...(verificationRequired && { phoneVerifiedAt: { $type: 'date' } }) };
  const configuredFor = async owner => config.enabled && Boolean(await User.exists({ _id: owner, ...shopFilter }));
  async function findCustomer(owner, id) {
    const customer = await Customer.findOne({ owner, clientId: id, deletedAt: null }).select('phone').lean();
    const phone = normalizePhone(customer?.phone || '');
    return /^923\d{9}$/.test(phone) ? phone : null;
  }
  const path = '/whatsapp/reminders/:id';
  app.get(path, async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const available = await configuredFor(req.owner);
    const phone = available ? await findCustomer(req.owner, id) : null;
    const consent = phone && await ReminderConsent.exists({ owner: req.owner, phone, customerId: id, enabled: true });
    res.json({ available: Boolean(phone), enabled: Boolean(consent), weekday: config.weekday, hour: config.hour });
  });
  app.post(path, accountWrite(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const input = z.object({ enabled: z.boolean(), phone: z.string().regex(/^923\d{9}$/) }).parse(req.body);
    const phone = await findCustomer(req.owner, id);
    if (!phone || phone !== input.phone || (input.enabled && !await configuredFor(req.owner))) {
      return res.status(409).json({ error: 'whatsappReminderUnavailable' });
    }
    await ReminderConsent.updateOne({ owner: req.owner, phone }, { $set: { enabled: input.enabled, customerId: id } }, { upsert: true });
    res.json({ enabled: input.enabled });
  }));

  async function sendSlot(slot) {
    const shop = await User.findOne(shopFilter).select('_id').lean();
    if (!shop) return;
    const owner = shop._id;
    const week = reminderWeek(slot);
    const consents = ReminderConsent.find({ owner, enabled: true }).select('phone customerId').lean().cursor();
    for await (const consent of consents) {
      // Serialize the decision with ledger changes and opt-outs. Persist the attempt before contacting Meta.
      const payload = await withAccountLock(owner, async () => {
        if (reminderSlot(now(), config.weekday, config.hour) !== slot ||
          !await ReminderConsent.exists({ _id: consent._id, customerId: consent.customerId, enabled: true })) return null;
        const customer = await Customer.findOne({ owner, clientId: consent.customerId, phone: consent.phone, deletedAt: null })
          .select('phone name clientId').lean();
        if (!customer) return null;
        const [total] = await Transaction.aggregate([
          { $match: { owner, party: customer.clientId, deletedAt: null, type: { $in: ['credit_given', 'payment_received'] } } },
          { $group: { _id: null, balance: { $sum: { $cond: [
            { $eq: ['$type', 'credit_given'] }, '$amount', { $multiply: ['$amount', -1] }
          ] } } } }
        ]);
        if (!(total?.balance > 0) || !await configuredFor(owner)) return null;
        const key = { owner, phone: customer.phone, slot: week };
        const result = await ReminderDelivery.updateOne(key, { $setOnInsert: { status: 'attempted' } },
          { upsert: true, timestamps: { updatedAt: false } });
        if (!result.upsertedCount) return null;
        return { key, body: reminderTemplate(config, customer.phone, customer.name, total.balance) };
      });
      if (!payload) continue;
      try {
        const response = await request('https://graph.facebook.com/' + config.version + '/' + config.phoneId + '/messages', {
          method: 'POST', headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload.body), signal: AbortSignal.timeout(8000)
        });
        const result = await response.json();
        const messageId = result.messages?.[0]?.id;
        await ReminderDelivery.updateOne(payload.key, { $set: messageId && response.ok
          ? { status: 'accepted', messageId } : { status: 'failed' } });
      } catch {
        // The provider may have received a timed-out request. Keep the slot claimed to prevent a duplicate.
        console.warn('WhatsApp reminder delivery unconfirmed');
      }
    }
  }
  let running = false;
  let complete = null;
  async function tick() {
    if (!config.enabled) return;
    const slot = reminderSlot(now(), config.weekday, config.hour);
    if (!slot || running || complete === slot) return;
    running = true;
    try { await sendSlot(slot); complete = slot; }
    catch (error) { console.error('WhatsApp reminder schedule:', error.name); }
    finally { running = false; }
  }
  return { tick, start() {
    if (!config.enabled) return;
    tick();
    setInterval(tick, 60_000).unref();
  } };
}
