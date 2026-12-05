import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { Customer, Supplier, Transaction, User, ShareToken, WhatsAppMessage, StaffAccess, ReminderConsent, ReminderDelivery,
  WhatsAppLink, WhatsAppBotReceipt } from './models.js';
import { delta, partyType, money, monthKey, monthly } from './math.js';
import { mountAccounts, phone, renderAccountError, resumeAccountDeletions, withAccountLock } from './accounts.js';
import { launchConfig } from './runtime-config.js';
import { mountWhatsAppWebhook } from './whatsapp.js';
import { mountWhatsAppReminders } from './whatsapp-reminders.js';
import { createWhatsAppBot } from './whatsapp-bot.js';
import { reportCache } from './report-cache.js';

const { MONGODB_URI, JWT_SECRET, TRUST_PROXY = 0 } = process.env;
const config = launchConfig(process.env);
const app = express();
app.set('trust proxy', Number(TRUST_PROXY));
app.use(helmet(), cors());
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
const whatsappBot = createWhatsAppBot(process.env, { monthlyReport, monthKey });
const whatsappInbox = mountWhatsAppWebhook(app, process.env, config.verificationRequired, whatsappBot);
app.use(rateLimit({ windowMs: 60000, limit: 240 }));
app.use(express.json({ limit: '256kb' }));

app.locals.verificationRequired = config.verificationRequired;
const { requireAccount, accountWrite } = mountAccounts(app, config, JWT_SECRET);

const hash = token => createHash('sha256').update(token).digest('hex');
const translations = JSON.parse(await readFile(new URL('./share-locales.json', import.meta.url), 'utf8'));
const languages = Object.keys(translations);
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch]);
app.get('/health', (req, res) => res.json({ ok: true }));
app.get('/health/ready', async (req, res) => {
  if (mongoose.connection.readyState !== 1) return res.status(503).json({ ok: false });
  try {
    await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 2000 });
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});
app.get('/share/:token', async (req, res) => {
  const token = await ShareToken.findOne({ hash: hash(req.params.token), expires: { $gt: new Date() } }).lean();
  if (!token || !await User.exists({ _id: token.owner, deletionRequestedAt: null,
    ...(config.verificationRequired && { phoneVerifiedAt: { $type: 'date' } }) })) return res.sendStatus(404);
  const person = await Customer.findOne({ owner: token.owner, clientId: token.party, deletedAt: null }).lean();
  if (!person) return res.sendStatus(404);
  const entries = await Transaction.find({ owner: token.owner, party: token.party, deletedAt: null,
    type: { $in: ['credit_given', 'payment_received'] } }).sort({ date: 1 }).lean();
  const balance = entries.reduce((sum, entry) => sum + delta(entry.type, entry.amount), 0);
  const language = languages.includes(token.language) ? token.language : 'ur';
  const direction = ['roman-ur', 'en'].includes(language) ? 'ltr' : 'rtl';
  const labels = { ...translations.ur, ...translations[language] };
  res.type('html').send('<!doctype html><html lang="' + language + '" dir="' + direction + '"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">' +
    '<title>' + escape(labels.brand) + '</title><main><h1>' + escape(person.name) +
    '</h1><p>' + escape(labels.balance) + ' · <bdi>' + money(balance) + '</bdi></p><ul>' +
    entries.map(entry => '<li>' + escape(labels[entry.type]) + ' · <bdi>' +
      new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi' }).format(entry.date) + ' · ' +
      money(entry.amount) + '</bdi>' + (entry.note ? ' · ' + escape(entry.note) : '') + '</li>').join('') +
    '</ul></main></html>');
});
app.use(requireAccount);
app.get('/whatsapp/inbox', whatsappInbox);
whatsappBot.mount(app, accountWrite);
const whatsappReminders = mountWhatsAppReminders(app, process.env, accountWrite, config.verificationRequired);

const collections = { customers: Customer, suppliers: Supplier, transactions: Transaction };
const collectionName = z.enum(['customers', 'suppliers', 'transactions']);
const id = z.string().uuid();
const partyData = z.object({ name: z.string().trim().min(1).max(80), phone: z.union([phone, z.literal('')]).optional() });
const types = ['credit_given', 'payment_received', 'stock_credit', 'payment_made', 'sale', 'expense', 'cash_stock'];
const transactionData = z.object({
  type: z.enum(types), amount: z.number().int().positive().max(999999999), party: id.nullable().optional(),
  date: z.iso.datetime().transform(value => new Date(value)), note: z.string().trim().max(200).optional()
});
const operation = z.object({
  collection: collectionName, clientId: id, action: z.enum(['create', 'edit', 'delete']), data: z.unknown().optional()
});
const syncOperation = operation.extend({
  action: z.enum(['create', 'update', 'delete', 'restore']),
  mutationId: id, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime()
}).refine(change => Date.parse(change.createdAt) <= Date.parse(change.updatedAt));
const syncBatch = z.object({
  operations: z.array(syncOperation).max(100),
  lastSyncedAt: z.iso.datetime().nullable()
});
const active = owner => ({ owner, deletedAt: null });
const fail = (status, message) => Object.assign(new Error(message), { status });
const privateFields = '-_id -owner -__v -serverUpdatedAt -lastAuditAt -audit -staffCreator';
const auditEvent = (actor, action) => ({ actor, action, at: new Date() });
const auditPush = event => ({ audit: { $each: [event], $slice: -20 } });

app.get('/ledger/activity', async (req, res) => {
  const batches = await Promise.all(Object.entries(collections).map(async ([collection, Model]) => {
    const records = await Model.find({ owner: req.owner, lastAuditAt: { $exists: true } })
      .select('clientId name type amount lastAuditAt audit -_id').sort({ lastAuditAt: -1, _id: -1 }).limit(50).lean();
    return records.flatMap(record => record.audit.map(({ action, actor, actorName, at }, index) => ({
      id: collection + ':' + record.clientId + ':' + index, collection, clientId: record.clientId, action,
      actor: String(actor) === String(req.owner) ? 'owner' : 'staff', actorName, at,
      name: record.name, type: record.type, amount: record.amount
    })));
  }));
  res.json({ entries: batches.flat().sort((a, b) => b.at - a.at).slice(0, 50) });
});

async function apply(owner, input) {
  const { collection, clientId, action, data } = operation.parse(input);
  const Model = collections[collection];
  const key = { owner, clientId };
  const event = auditEvent(owner, action);
  if (action === 'delete') {
    // Retain tombstones so a retry cannot bring back an undone entry.
    // A removed party's history is excluded from active balances and reports.
    const record = await Model.findOne(key).select('deletedAt').lean();
    if (record?.deletedAt) return;
    await Model.updateOne(key, { $set: { deletedAt: event.at, lastAuditAt: event.at },
      $push: auditPush(event), $currentDate: { serverUpdatedAt: true } }, { upsert: true });
    return;
  }
  const parsed = collection === 'transactions' ? transactionData.parse(data) : partyData.parse(data);
  if (action === 'create' && await Model.exists(key)) return;
  if (collection === 'transactions') {
    const group = partyType(parsed.type);
    if (group && !await collections[group].exists({ ...active(owner), clientId: parsed.party })) {
      throw fail(409, 'party');
    }
    if (!group && parsed.party) throw fail(400, 'party');
  }
  if (action === 'edit') {
    await Model.updateOne({ ...key, deletedAt: null }, { $set: { ...parsed, lastAuditAt: event.at },
      $push: auditPush(event), $currentDate: { serverUpdatedAt: true } });
  } else {
    try {
      await Model.updateOne(key, { $setOnInsert: { ...parsed, lastAuditAt: event.at, audit: [event] },
        $currentDate: { serverUpdatedAt: true } }, { upsert: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
  }
}
async function snapshot(owner) {
  const [customers, suppliers, transactions] = await Promise.all(
    Object.values(collections).map(Model => Model.find(active(owner)).select(privateFields).lean())
  );
  const ids = { customers: new Set(customers.map(p => p.clientId)), suppliers: new Set(suppliers.map(p => p.clientId)) };
  return { customers, suppliers, transactions: transactions.filter(entry => {
    const group = partyType(entry.type);
    return !group || ids[group].has(entry.party);
  }) };
}

const shopId = z.string().regex(/^[a-f0-9]{24}$/i);
const inviteLimit = rateLimit({ windowMs: 60_000, limit: 20, keyGenerator: req => String(req.owner) });
const activeShop = owner => User.exists({ _id: owner, deletionRequestedAt: null,
  ...(config.verificationRequired && { phoneVerifiedAt: { $type: 'date' } }) });

app.get('/staff/access', async (req, res) => {
  const now = new Date();
  const [members, access] = await Promise.all([
    StaffAccess.find({ owner: req.owner, $or: [{ staff: { $exists: true } }, { expires: { $gt: now } }] })
      .select('label staff expires').sort({ createdAt: -1 }).limit(50).lean(),
    StaffAccess.find({ staff: req.owner }).select('owner label').limit(50).lean()
  ]);
  const owners = await User.find({ _id: { $in: access.map(item => item.owner) }, deletionRequestedAt: null })
    .select('phone').lean();
  const numbers = new Map(owners.map(owner => [String(owner._id), owner.phone]));
  res.json({ members: members.map(member => ({ id: member._id, label: member.label, joined: Boolean(member.staff) })),
    shops: access.filter(item => numbers.has(String(item.owner)))
      .map(item => ({ id: item.owner, phone: numbers.get(String(item.owner)), label: item.label })) });
});

app.post('/staff/invite', inviteLimit, accountWrite(async (req, res) => {
  const { label } = z.object({ label: z.string().trim().min(1).max(60) }).parse(req.body);
  const count = await StaffAccess.countDocuments({ owner: req.owner,
    $or: [{ staff: { $exists: true } }, { expires: { $gt: new Date() } }] });
  if (count >= 50) throw fail(409, 'staffLimit');
  const code = randomBytes(16).toString('hex');
  await StaffAccess.create({ owner: req.owner, label, inviteHash: hash(code),
    expires: new Date(Date.now() + 24 * 60 * 60 * 1000) });
  res.json({ code });
}));

app.post('/staff/accept', inviteLimit, async (req, res) => {
  const { code } = z.object({ code: z.string().trim().toLowerCase().regex(/^[a-f0-9]{32}$/) }).parse(req.body);
  const filter = { inviteHash: hash(code), expires: { $gt: new Date() },
    owner: { $ne: req.owner }, staff: { $exists: false } };
  const invite = await StaffAccess.findOne(filter).select('owner').lean();
  if (!invite) throw fail(404, 'staffInviteInvalid');
  const accepted = await withAccountLock(invite.owner, async () => {
    if (!await activeShop(invite.owner) || !await activeShop(req.owner)) return null;
    return StaffAccess.findOneAndUpdate(filter,
      { $set: { staff: req.owner }, $unset: { inviteHash: 1, expires: 1 } }, { returnDocument: 'after' });
  });
  if (!accepted) throw fail(404, 'staffInviteInvalid');
  res.json({ ok: true });
});

app.post('/staff/revoke', accountWrite(async (req, res) => {
  const { id } = z.object({ id: shopId }).parse(req.body);
  await StaffAccess.deleteOne({ _id: id, owner: req.owner });
  res.json({ ok: true });
}));

async function staffShop(req, res, handle) {
  const owner = new mongoose.Types.ObjectId(shopId.parse(req.params.shop));
  await withAccountLock(owner, async () => {
    const member = await StaffAccess.findOne({ owner, staff: req.owner }).select('label').lean();
    if (!member || !await activeShop(owner) || !await activeShop(req.owner)) throw fail(404, 'staffAccessUnavailable');
    return handle(owner, member);
  });
}

app.get('/staff/shops/:shop/ledger', (req, res) => staffShop(req, res, async owner => {
  const { customers, suppliers, transactions } = await snapshot(owner);
  const parties = rows => rows.map(({ clientId, name }) => ({ clientId, name }));
  res.json({ customers: parties(customers), suppliers: parties(suppliers), transactions });
}));

app.post('/staff/shops/:shop/entries', (req, res) => staffShop(req, res, async (owner, member) => {
  const { clientId, data } = z.object({ clientId: id, data: transactionData }).parse(req.body);
  const key = { owner, clientId };
  const existing = await Transaction.findOne(key).select('staffCreator').lean();
  if (existing && String(existing.staffCreator) !== String(req.owner)) throw fail(409, 'duplicate');
  if (!existing) {
    const group = partyType(data.type);
    if (group && !await collections[group].exists({ ...active(owner), clientId: data.party })) throw fail(409, 'party');
    if (!group && data.party) throw fail(400, 'party');
    const event = { ...auditEvent(req.owner, 'create'), actorName: member.label };
    await Transaction.updateOne(key,
      { $setOnInsert: { ...data, staffCreator: req.owner, lastAuditAt: event.at, audit: [event] },
        $currentDate: { serverUpdatedAt: true } },
      { upsert: true });
    reportCache.invalidate(owner);
  }
  res.json({ ok: true });
}));

app.get('/ledger', async (req, res) => res.json(await snapshot(req.owner)));
app.get('/ledger/:collection', async (req, res) => {
  const collection = collectionName.parse(req.params.collection);
  const rows = collection === 'transactions' ? (await snapshot(req.owner)).transactions
    : await collections[collection].find(active(req.owner)).select(privateFields).lean();
  res.json(rows);
});
app.get('/ledger/:collection/:id', async (req, res) => {
  const collection = collectionName.parse(req.params.collection);
  const clientId = id.parse(req.params.id);
  const row = await collections[collection].findOne({ ...active(req.owner), clientId }).select(privateFields).lean();
  if (!row) return res.sendStatus(404);
  const group = collection === 'transactions' && partyType(row.type);
  if (group && !await collections[group].exists({ ...active(req.owner), clientId: row.party })) return res.sendStatus(404);
  res.json(row);
});
for (const [method, action] of [['post', 'create'], ['put', 'edit'], ['delete', 'delete']]) {
  app[method]('/ledger/:collection/:id', accountWrite(async (req, res) => {
    try {
      await apply(req.owner, { collection: req.params.collection, clientId: req.params.id, action, data: req.body });
    } finally {
      reportCache.invalidate(req.owner);
    }
    res.sendStatus(204);
  }));
}
async function applySync(owner, change) {
  const { collection, clientId, action, mutationId, data } = change;
  const Model = collections[collection];
  const key = { owner, clientId };
  const createdAt = new Date(change.createdAt);
  const updatedAt = new Date(change.updatedAt);
  const event = auditEvent(owner, action);
  const newerThan = { ...key, $or: [
    { updatedAt: { $exists: false } }, { updatedAt: { $lt: updatedAt } },
    { updatedAt, mutationId: { $exists: false } }, { updatedAt, mutationId: { $lt: mutationId } }
  ] };
  const current = await Model.findOne(key).select(privateFields).lean();
  if (action === 'restore' && current) return current;
  if (current?.updatedAt && (current.updatedAt > updatedAt ||
      (+current.updatedAt === +updatedAt && (current.mutationId ?? '') >= mutationId))) return current;

  let parsed = {};
  if (action !== 'delete') {
    parsed = (collection === 'transactions' ? transactionData : partyData).parse(data);
    if (collection === 'transactions') {
      const group = partyType(parsed.type);
      // A transaction can arrive after its party was deleted on another device.
      // Keep its history underneath the party tombstone.
      if (group && !await collections[group].exists({ owner, clientId: parsed.party })) throw fail(409, 'party');
      if (!group && parsed.party) throw fail(400, 'party');
    }
  }
  if (action === 'restore') {
    try {
      await Model.updateOne(key, {
        $setOnInsert: { ...parsed, owner, clientId, createdAt, updatedAt, mutationId, deletedAt: null,
          lastAuditAt: event.at, audit: [event] },
        $currentDate: { serverUpdatedAt: true }
      }, { upsert: true, timestamps: false });
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
    return Model.findOne(key).select(privateFields).lean();
  }
  const update = {
    $set: { ...parsed, updatedAt, mutationId, deletedAt: action === 'delete' ? updatedAt : null, lastAuditAt: event.at },
    $setOnInsert: { owner, clientId, createdAt },
    $push: auditPush(event),
    $currentDate: { serverUpdatedAt: true }
  };
  try {
    await Model.updateOne(newerThan, update, { upsert: true, timestamps: false });
  } catch (error) {
    if (error.code !== 11000) throw error;
    // An overlapping request may have inserted the identity first.
    await Model.updateOne(newerThan, update, { timestamps: false });
  }
  return Model.findOne(key).select(privateFields).lean();
}

app.post('/sync', accountWrite(async (req, res) => {
  try {
    return await sync(req, res);
  } finally {
    if ((Array.isArray(req.body) ? req.body : req.body?.operations)?.length) reportCache.invalidate(req.owner);
  }
}));
async function sync(req, res) {
  // Support existing app installs until their local ledgers have migrated.
  if (Array.isArray(req.body)) {
    const changes = z.array(operation).max(100).parse(req.body);
    const rejected = [];
    for (const [index, change] of changes.entries()) {
      try { await apply(req.owner, change); }
      catch (error) {
        if (!(error instanceof z.ZodError) && ![400, 409].includes(error.status)) throw error;
        rejected.push(index);
      }
    }
    return res.json({ ...(await snapshot(req.owner)), rejected });
  }
  const { operations, lastSyncedAt } = syncBatch.parse(req.body);
  const rejected = [];
  const confirmed = [];
  for (const change of operations) {
    try {
      confirmed.push({ collection: change.collection, record: await applySync(req.owner, change) });
    } catch (error) {
      if (!(error instanceof z.ZodError) && ![400, 409].includes(error.status)) throw error;
      rejected.push(change.mutationId);
    }
  }
  // Server time tracks delivery independently of the device clock used for conflicts.
  const { localTime } = await mongoose.connection.db.command({ hello: 1 });
  const receivedCursor = lastSyncedAt ? new Date(lastSyncedAt) : null;
  const cursor = receivedCursor && receivedCursor <= localTime ? receivedCursor : null;
  const window = cursor ? { serverUpdatedAt: { $gte: cursor, $lt: localTime } } : {};
  const changes = Object.fromEntries(await Promise.all(Object.entries(collections).map(async ([name, Model]) =>
    [name, await Model.find({ owner: req.owner, ...window }).select(privateFields).lean()]
  )));
  res.json({ confirmed, changes, rejected, lastSyncedAt: localTime });
}
app.get('/reports/monthly', async (req, res) => {
  const month = z.string().regex(/^(19|20)\d{2}-(0[1-9]|1[0-2])$/).parse(req.query.month ?? monthKey());
  res.json(await reportCache.get(req.owner, month, () => monthlyReport(req.owner, month)));
});

async function monthlyReport(owner, month) {
  const [year, number] = month.split('-').map(Number);
  const start = new Date(Date.UTC(year, number - 1, 1, -5));
  const end = new Date(Date.UTC(year, number, 1, -5));
  const [customers, suppliers] = await Promise.all([
    Customer.distinct('clientId', active(owner)), Supplier.distinct('clientId', active(owner))
  ]);
  const grouped = await Transaction.aggregate([
    { $match: { ...active(owner), $or: [
      { party: null }, { type: { $in: types.slice(0, 2) }, party: { $in: customers } },
      { type: { $in: types.slice(2, 4) }, party: { $in: suppliers } }
    ] } },
    { $group: { _id: '$type', total: { $sum: '$amount' },
      period: { $sum: { $cond: [{ $and: [{ $gte: ['$date', start] }, { $lt: ['$date', end] }] }, '$amount', 0] } } } }
  ]);
  const sums = field => Object.fromEntries(grouped.map(row => [row._id, row[field]]));
  return monthly(sums('total'), sums('period'));
}
app.post('/share/customer/:id', rateLimit({ windowMs: 60000, limit: 15 }), accountWrite(async (req, res) => {
  const party = id.parse(req.params.id);
  const { language } = z.object({ language: z.enum(languages).default('ur') }).parse(req.body ?? {});
  if (!await Customer.exists({ ...active(req.owner), clientId: party })) return res.sendStatus(404);
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + 7 * 86400000);
  await ShareToken.create({ owner: req.owner, party, hash: hash(token), expires, language });
  res.json({ url: config.publicUrl + '/share/' + token, expires });
}));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (renderAccountError(error, req, res)) return;
  if (error.message === 'verificationUnavailable') return res.status(503).json({ error: error.message });
  if (error instanceof z.ZodError) return res.status(400).json({ error: 'invalid' });
  if (error.code === 11000) return res.status(409).json({ error: 'duplicate' });
  if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: error.message });
  console.error(error.name);
  res.status(500).json({ error: 'server' });
});

await mongoose.connect(MONGODB_URI);
await Promise.all([User, Customer, Supplier, Transaction, ShareToken, WhatsAppMessage, StaffAccess, ReminderConsent, ReminderDelivery,
  WhatsAppLink, WhatsAppBotReceipt]
  .map(Model => Model.init()));
whatsappReminders.start();
const retryDeletions = () => resumeAccountDeletions().catch(error => console.error('Deletion recovery:', error.name));
retryDeletions();
setInterval(retryDeletions, 60000).unref();
app.listen(config.port, config.host, () => console.log('Dukaan Khata API listening on ' + config.port));
