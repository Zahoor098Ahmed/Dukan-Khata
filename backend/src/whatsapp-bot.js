import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { Customer, Supplier, Transaction, User, WhatsAppBotReceipt, WhatsAppLink } from './models.js';
import { withAccountLock } from './accounts.js';
import { digits, money, normalizePhone, partyType } from './math.js';
import { reportCache } from './report-cache.js';

const commands = {
  SALE: 'sale', KHARCHA: 'expense', STOCK: 'cash_stock', UDHAAR: 'credit_given',
  WAPAS: 'payment_received', SUPPLIER: 'stock_credit', DIYE: 'payment_made'
};
const help = 'BALANCE — lena aur dena\nSALE 500 — cash sale\nKHARCHA 250 — kharcha\nSTOCK 500 — naqad stock\n' +
  'UDHAAR Ali | 500 — customer udhaar\nWAPAS Ali | 200 — paise mile\n' +
  'SUPPLIER Ahmed | 500 — stock udhaar\nDIYE Ahmed | 200 — supplier ko adaigi\nCANCEL — pending entry hata dein';
const hash = value => createHash('sha256').update(value).digest('hex');
const verified = { deletionRequestedAt: null, phoneVerifiedAt: { $type: 'date' } };

export function parseBotCommand(input) {
  const text = digits(input).trim();
  if (text.length > 160) return null;
  const words = text.match(/^(\w+)(?:\s+([\s\S]+))?$/);
  if (!words) return null;
  const verb = words[1].toUpperCase();
  const args = words[2]?.trim() || '';
  if (['HELP', 'BALANCE', 'CANCEL'].includes(verb) && !args) return { verb };
  if (verb === 'LINK' && /^[a-f0-9]{32}$/i.test(args)) return { verb, code: args.toLowerCase() };
  if (verb === 'SAVE' && /^\d{6}$/.test(args)) return { verb, code: args };
  if (!Object.hasOwn(commands, verb)) return null;
  const type = commands[verb];
  const group = partyType(type);
  const parts = args.split('|').map(part => part.trim());
  if (group ? parts.length !== 2 || !parts[0] || parts[0].length > 80 : parts.length !== 1) return null;
  const value = parts.at(-1);
  if (!/^(?:\d{1,9}|\d{1,3}(?:[,٬]\d{3}){1,2})$/.test(value)) return null;
  const amount = Number(value.replace(/[,٬]/g, ''));
  if (amount <= 0) return null;
  return { verb, type, group, amount, target: group ? parts[0] : '' };
}

export function createWhatsAppBot(env, { monthlyReport, monthKey, request = fetch }) {
  const phone = normalizePhone(env.WHATSAPP_BOT_NUMBER || '');
  const phoneId = env.WHATSAPP_BOT_PHONE_ID || '';
  const businessAccount = env.WHATSAPP_BOT_BUSINESS_ACCOUNT_ID || '';
  const version = env.WHATSAPP_GRAPH_VERSION || '';
  const token = env.WHATSAPP_BOT_ACCESS_TOKEN;
  // Keep private shop commands away from the customer inbox channel.
  const configured = Boolean(env.WHATSAPP_BOT_ENABLED === 'true' && env.WHATSAPP_APP_SECRET &&
    env.WHATSAPP_VERIFY_TOKEN && token && /^\d{7,15}$/.test(phone) && /^\d+$/.test(phoneId) &&
    /^\d+$/.test(businessAccount) && /^v\d+\.\d+$/.test(version) && phoneId !== env.WHATSAPP_PHONE_NUMBER_ID);
  const model = group => group === 'customers' ? Customer : Supplier;

  function mount(app, accountWrite) {
    const limit = rateLimit({ windowMs: 60_000, limit: 8, keyGenerator: req => String(req.owner) });
    app.get('/whatsapp/bot', async (req, res) => {
      const user = configured && await User.findOne({ _id: req.owner, ...verified }).select('phone sessionVersion').lean();
      const link = user && await WhatsAppLink.exists({ owner: req.owner, phone: user.phone,
        version: user.sessionVersion ?? 0, linkedAt: { $type: 'date' } });
      res.json({ configured, verified: Boolean(user), linked: Boolean(link), number: configured ? phone : null });
    });
    app.post('/whatsapp/bot/link', limit, accountWrite(async (req, res) => {
      if (!configured) return res.sendStatus(404);
      const user = await User.findOne({ _id: req.owner, ...verified }).select('phone sessionVersion').lean();
      if (!user) return res.status(403).json({ error: 'verificationRequired' });
      const code = randomBytes(16).toString('hex');
      await WhatsAppLink.updateOne({ owner: req.owner }, {
        $set: { phone: user.phone, version: user.sessionVersion ?? 0, pairingHash: hash(code),
          pairingExpiresAt: new Date(Date.now() + 10 * 60_000) },
        $unset: { linkedAt: 1, draft: 1 }
      }, { upsert: true });
      res.json({ url: 'https://wa.me/' + phone + '?text=' + encodeURIComponent('LINK ' + code) });
    }));
    app.post('/whatsapp/bot/unlink', accountWrite(async (req, res) => {
      await WhatsAppLink.deleteOne({ owner: req.owner });
      res.json({ ok: true });
    }));
  }

  async function commandReply(user, command, now) {
    const owner = user._id;
    const identity = { owner, phone: user.phone, version: user.sessionVersion ?? 0 };
    if (command?.verb === 'LINK') {
      const result = await WhatsAppLink.updateOne({ ...identity, pairingHash: hash(command.code), pairingExpiresAt: { $gt: now } },
        { $set: { linkedAt: now }, $unset: { pairingHash: 1, pairingExpiresAt: 1 } });
      return result.modifiedCount ? 'Dukaan Khata link ho gaya. HELP likhein.\n\n' + help
        : 'Link code khatam ya ghalat hai. App se naya code kholein.';
    }
    const link = await WhatsAppLink.findOne({ ...identity, linkedAt: { $type: 'date' } }).lean();
    if (!link) return null;
    if (!command || command.verb === 'HELP') return help;
    if (command.verb === 'BALANCE') {
      const { receivable, payable, profit } = await reportCache.get(owner, monthKey(now),
        () => monthlyReport(owner, monthKey(now)));
      return 'Synced khata\nLena hai: ' + money(receivable) + '\nDena hai: ' + money(payable) +
        '\nIs mahine ka andaza: ' + money(profit);
    }
    if (command.verb === 'CANCEL') {
      await WhatsAppLink.updateOne(identity, { $unset: { draft: 1 } });
      return 'Pending entry hata di.';
    }
    if (command.verb === 'SAVE') {
      const draft = link.draft;
      if (!draft?.clientId || draft.code !== command.code || draft.expiresAt <= now) {
        return 'Save code ghalat ya expire ho gaya. Entry dobara likhein.';
      }
      const group = partyType(draft.type);
      if (group && !await model(group).exists({ owner, clientId: draft.party, deletedAt: null })) {
        await WhatsAppLink.updateOne(identity, { $unset: { draft: 1 } });
        return 'Yeh naam active khate mein nahi hai. App mein check karein.';
      }
      await Transaction.updateOne({ owner, clientId: draft.clientId }, {
        $setOnInsert: { type: draft.type, party: draft.party || null, amount: draft.amount, date: now,
          lastAuditAt: now, audit: [{ actor: owner, actorName: 'WhatsApp', action: 'create', at: now }] },
        $currentDate: { serverUpdatedAt: true }
      }, { upsert: true });
      reportCache.invalidate(owner);
      await WhatsAppLink.updateOne(identity, { $unset: { draft: 1 } });
      return 'Entry save ho gayi: ' + money(draft.amount) + '. App khulne par sync ho jayegi.';
    }
    let person;
    if (command.group) {
      const matches = await model(command.group).find({ owner, name: command.target, deletedAt: null })
        .collation({ locale: 'en', strength: 2 }).select('clientId name').limit(2).lean();
      if (matches.length !== 1) return 'Is naam ka ek khata nahi mila. App mein naam check karein aur poora naam likhein.';
      [person] = matches;
    }
    const code = String(randomInt(100000, 1000000));
    await WhatsAppLink.updateOne(identity, { $set: { draft: {
      clientId: randomUUID(), code, type: command.type, amount: command.amount, party: person?.clientId,
      target: person?.name, expiresAt: new Date(+now + 10 * 60_000)
    } } });
    return command.verb + (person ? ' · ' + person.name : '') + ' · ' + money(command.amount) +
      '\nSave karne ke liye SAVE ' + code + ' likhein. Rehne dein to CANCEL likhein.';
  }

  async function receive(text) {
    const now = new Date();
    if (!configured || text.outgoing || Math.abs(+now - +text.date) > 15 * 60_000) return;
    const user = await User.findOne({ ...verified, phone: text.peer }).select('_id').lean();
    if (!user) return;
    const receipt = await withAccountLock(user._id, async () => {
      const identity = { owner: user._id, messageId: text.messageId };
      const existing = await WhatsAppBotReceipt.findOne(identity).lean();
      if (existing) return existing;
      const recent = await WhatsAppBotReceipt.countDocuments({ owner: user._id,
        createdAt: { $gte: new Date(+now - 60_000) } });
      if (recent >= 20) return null;
      const current = await User.findOne({ _id: user._id, phone: text.peer, ...verified })
        .select('phone sessionVersion').lean();
      if (!current) return null;
      const reply = await commandReply(current, parseBotCommand(text.body), now);
      return WhatsAppBotReceipt.create({ ...identity, reply: reply || undefined, state: reply ? 'queued' : 'ignored' });
    });
    if (receipt?.state !== 'queued') return;
    const claim = await WhatsAppBotReceipt.updateOne({ _id: receipt._id, state: 'queued' }, { $set: { state: 'attempted' } });
    if (!claim.modifiedCount) return;
    try {
      const response = await request('https://graph.facebook.com/' + version + '/' + phoneId + '/messages', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: text.peer, type: 'text', text: { body: receipt.reply } }),
        signal: AbortSignal.timeout(5000)
      });
      await WhatsAppBotReceipt.updateOne({ _id: receipt._id }, {
        $set: { state: response.ok ? 'accepted' : 'failed' }, $unset: { reply: 1 }
      });
    } catch {
      await WhatsAppBotReceipt.updateOne({ _id: receipt._id }, { $unset: { reply: 1 } });
      console.warn('WhatsApp bot reply unconfirmed');
    }
  }
  return { configured, businessAccount, phoneId, mount, receive };
}
