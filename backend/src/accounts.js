import express from 'express';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Customer, Supplier, Transaction, User, ShareToken, WhatsAppMessage, StaffAccess, ReminderConsent, ReminderDelivery,
  WhatsAppLink, WhatsAppBotReceipt } from './models.js';
import { digits, normalizePhone } from './math.js';
import { phoneVerifier, failed } from './phone-verification.js';
import { accountDeletedPage, deletionPage, privacyPage } from './account-pages.js';
import { reportCache } from './report-cache.js';

export const phone = z.string().max(30).transform(normalizePhone).pipe(z.string().regex(/^923[0-9]{9}$/));
const pin = z.string().transform(digits).pipe(z.string().regex(/^\d{4}$/));
const code = z.string().transform(digits).pipe(z.string().regex(/^\d{4,10}$/)).optional();
const credentials = z.object({ phone, pin, code });
const phoneInput = z.object({ phone });
const deletionInput = z.object({ pin });
const webDeletionInput = credentials.extend({ confirm: z.literal('yes') });
const active = { deletionRequestedAt: null };
const locks = new Map();
const dummyHash = await bcrypt.hash('0000', 12);

export function withAccountLock(owner, task) {
  const key = String(owner);
  const run = (locks.get(key) || Promise.resolve()).catch(() => {}).then(task);
  locks.set(key, run);
  return run.finally(() => { if (locks.get(key) === run) locks.delete(key); });
}
async function purgeAccount(owner) {
  reportCache.invalidate(owner);
  await Promise.all([Customer, Supplier, Transaction, ShareToken, WhatsAppMessage, ReminderConsent, ReminderDelivery,
    WhatsAppLink, WhatsAppBotReceipt]
    .map(model => model.deleteMany({ owner })));
  await StaffAccess.deleteMany({ $or: [{ owner }, { staff: owner }] });
  await User.deleteOne({ _id: owner, deletionRequestedAt: { $type: 'date' } });
}
export async function resumeAccountDeletions() {
  const pending = await User.find({ deletionRequestedAt: { $type: 'date' } }).select('_id').limit(50).lean();
  await Promise.all(pending.map(({ _id }) => withAccountLock(_id, () => purgeAccount(_id))));
}

export function mountAccounts(app, config, secret) {
  const verifier = phoneVerifier(config);
  const authLimit = rateLimit({ windowMs: 15 * 60000, limit: 15, skipSuccessfulRequests: true,
    message: { error: 'tryLater' } });
  const phoneLimit = rateLimit({ windowMs: 15 * 60000, limit: 8, skipSuccessfulRequests: true,
    keyGenerator: req => req.fields.phone, message: { error: 'tryLater' } });
  const sendIpLimit = rateLimit({ windowMs: 15 * 60000, limit: 12, message: { error: 'tryLater' } });
  const sendPhoneLimit = rateLimit({ windowMs: 15 * 60000, limit: 3,
    keyGenerator: req => req.fields.phone, message: { error: 'tryLater' } });
  const read = schema => (req, res, next) => {
    req.fields = schema.parse(req.body);
    next();
  };
  const sign = user => ({ phone: user.phone, token: jwt.sign({ version: user.sessionVersion || 0 }, secret, {
    subject: String(user._id), expiresIn: '30d', algorithm: 'HS256'
  }) });
  function identity(req) {
    try {
      const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
      if (!bearer || bearer.length > 2048) throw new Error();
      const { sub, version = 0 } = jwt.verify(bearer, secret, { algorithms: ['HS256'] });
      if (!sub || !mongoose.isObjectIdOrHexString(sub)) throw new Error();
      return { owner: new mongoose.Types.ObjectId(sub), version };
    } catch { throw failed(401, 'session'); }
  }
  async function allowed(owner, version) {
    const user = await User.findById(owner).select('sessionVersion phoneVerifiedAt deletionRequestedAt').lean();
    if (!user || user.deletionRequestedAt) throw failed(410, 'accountDeleted');
    if ((user.sessionVersion ?? 0) !== version) throw failed(401, 'session');
    if (config.verificationRequired && !user.phoneVerifiedAt) throw failed(403, 'verificationRequired');
  }
  async function checkedUser(number, secretPin, includeDeleting = false) {
    const user = await User.findOne({ phone: number, ...(includeDeleting ? {} : active) });
    if (!await bcrypt.compare(secretPin, user?.pinHash || dummyHash) || !user) throw failed(401, 'credentials');
    return user;
  }
  async function deleteVerified(owner, suppliedPin, version) {
    await withAccountLock(owner, async () => {
      const user = await User.findById(owner);
      // A signed request can be retried after the account was already removed.
      if (!user) return;
      if (version !== undefined && (user.sessionVersion ?? 0) !== version) throw failed(401, 'session');
      if (!await bcrypt.compare(suppliedPin, user.pinHash)) throw failed(401, 'credentials');
      if (!user.deletionRequestedAt) {
        const marked = await User.updateOne({ _id: owner, pinHash: user.pinHash, ...active },
          { $set: { deletionRequestedAt: new Date() } });
        if (marked.matchedCount !== 1) throw failed(401, 'session');
      }
      await purgeAccount(owner);
    });
  }

  app.get('/auth/config', (req, res) => res.json({ verificationRequired: config.verificationRequired,
    recoveryAvailable: config.verificationRequired }));
  app.post('/auth/verification/start', sendIpLimit, read(phoneInput), sendPhoneLimit, async (req, res) => {
    await verifier.send(req.fields.phone);
    res.json({ sent: true });
  });
  app.post('/auth/:mode', authLimit, read(credentials), phoneLimit, async (req, res) => {
    const { phone: number, pin: secretPin, code: otp } = req.fields;
    let user;
    switch (req.params.mode) {
      case 'register': {
        if (config.verificationRequired && !otp) throw failed(403, 'verificationRequired');
        if (await User.exists({ phone: number })) throw failed(409, 'duplicate');
        if (config.verificationRequired) await verifier.verify(number, otp);
        user = await User.create({ phone: number, pinHash: await bcrypt.hash(secretPin, 12),
          phoneVerifiedAt: config.verificationRequired ? new Date() : undefined });
        break;
      }
      case 'login':
        user = await checkedUser(number, secretPin);
        if (config.verificationRequired && !user.phoneVerifiedAt) throw failed(403, 'verificationRequired');
        break;
      case 'verify':
        user = await checkedUser(number, secretPin);
        if (!user.phoneVerifiedAt) {
          await verifier.verify(number, otp);
          user = await User.findOneAndUpdate({ _id: user._id, pinHash: user.pinHash, ...active }, { $set: { phoneVerifiedAt: new Date() } },
            { returnDocument: 'after' });
          if (!user) throw failed(401, 'credentials');
        }
        break;
      case 'recover': {
        await verifier.verify(number, otp);
        user = await User.findOneAndUpdate({ phone: number, ...active, phoneVerifiedAt: { $type: 'date' } },
          { $set: { pinHash: await bcrypt.hash(secretPin, 12) }, $inc: { sessionVersion: 1 } }, { returnDocument: 'after' });
        if (!user) throw failed(401, 'credentials');
        break;
      }
      default: return res.sendStatus(404);
    }
    res.json(sign(user));
  });

  app.get('/privacy', (req, res) => res.type('html').send(privacyPage(config)));
  app.get('/account-deletion', (req, res) => res.type('html').send(deletionPage(config.verificationRequired)));
  const form = express.urlencoded({ extended: false, limit: '4kb' });
  app.post('/account-deletion/code', form, sendIpLimit, read(phoneInput), sendPhoneLimit, async (req, res) => {
    await verifier.send(req.fields.phone);
    res.type('html').send(deletionPage(config.verificationRequired, 'Code sent. Enter your number, PIN and code below.'));
  });
  app.post('/account-deletion', form, authLimit, read(webDeletionInput), phoneLimit, async (req, res) => {
    const { phone: number, pin: secretPin, code: otp } = req.fields;
    const user = await checkedUser(number, secretPin, true);
    if (config.verificationRequired) await verifier.verify(number, otp);
    await deleteVerified(user._id, secretPin, user.sessionVersion ?? 0);
    res.type('html').send(accountDeletedPage());
  });
  app.post('/account/delete', authLimit, async (req, res) => {
    const { owner, version } = identity(req);
    const fields = deletionInput.parse(req.body);
    await deleteVerified(owner, fields.pin, version);
    res.json({ deleted: true });
  });

  return {
    async requireAccount(req, res, next) {
      const account = identity(req);
      await allowed(account.owner, account.version);
      req.owner = account.owner;
      req.accountVersion = account.version;
      next();
    },
    accountWrite(handler) {
      return (req, res) => withAccountLock(req.owner, async () => {
        await allowed(req.owner, req.accountVersion);
        return handler(req, res);
      });
    }
  };
}

export function renderAccountError(error, req, res) {
  if (!req.path.startsWith('/account-deletion')) return false;
  const limit = error.status === 429;
  const invalid = ['credentials', 'wrongCode', 'verificationRequired'].includes(error.message) || error instanceof z.ZodError;
  const message = limit ? 'Too many attempts. Try again later.'
    : invalid ? 'Check the phone number, PIN, SMS code and confirmation.'
      : 'Account deletion could not finish. Please try again.';
  res.status(limit ? 429 : invalid ? 400 : 503).type('html').send(deletionPage(req.app.locals.verificationRequired, message));
  return true;
}
