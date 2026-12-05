import mongoose from 'mongoose';

const { Schema } = mongoose;
const owner = { type: Schema.Types.ObjectId, required: true, index: true };
export const User = mongoose.model('User', new Schema({
  phone: { type: String, required: true, unique: true },
  pinHash: { type: String, required: true },
  phoneVerifiedAt: Date,
  sessionVersion: { type: Number, default: 0 },
  deletionRequestedAt: Date
}));
const partyFields = {
  owner, clientId: { type: String, required: true },
  name: { type: String, required: true }, phone: String, deletedAt: Date
};
function ledgerModel(name, fields) {
  const auditEvent = new Schema({
    actor: Schema.Types.ObjectId, actorName: String, action: String, at: Date
  }, { _id: false });
  const schema = new Schema({
    ...fields, mutationId: String, serverUpdatedAt: Date, lastAuditAt: Date, audit: { type: [auditEvent], default: undefined }
  }, { timestamps: true });
  schema.index({ owner: 1, clientId: 1 }, { unique: true });
  schema.index({ owner: 1, serverUpdatedAt: 1 });
  schema.index({ owner: 1, lastAuditAt: -1, _id: -1 }, { partialFilterExpression: { lastAuditAt: { $exists: true } } });
  if (name === 'Transaction') schema.index({ owner: 1, deletedAt: 1, party: 1, type: 1, date: 1 });
  return mongoose.model(name, schema);
}
export const Customer = ledgerModel('Customer', partyFields);
export const Supplier = ledgerModel('Supplier', partyFields);
export const Transaction = ledgerModel('Transaction', {
  owner, clientId: { type: String, required: true }, type: { type: String, required: true },
  party: String, amount: { type: Number, required: true }, note: String,
  date: { type: Date, required: true }, deletedAt: Date, staffCreator: Schema.Types.ObjectId
});
export const ShareToken = mongoose.model('ShareToken', new Schema({
  owner, party: String, hash: { type: String, unique: true },
  language: { type: String, default: 'ur' },
  expires: { type: Date, expires: 0 }
}));

const whatsAppSchema = new Schema({
  owner, businessAccount: { type: String, required: true },
  phoneId: { type: String, required: true }, messageId: { type: String, required: true },
  peer: { type: String, required: true }, body: { type: String, required: true },
  date: { type: Date, required: true }, outgoing: { type: Boolean, required: true }
});
whatsAppSchema.index({ owner: 1, businessAccount: 1, phoneId: 1, messageId: 1 }, { unique: true });
whatsAppSchema.index({ owner: 1, businessAccount: 1, phoneId: 1, date: -1, _id: -1 });
export const WhatsAppMessage = mongoose.model('WhatsAppMessage', whatsAppSchema);

const staffAccess = new Schema({
  owner, staff: { type: Schema.Types.ObjectId, index: true }, label: { type: String, required: true },
  inviteHash: String, expires: Date
}, { timestamps: true });
staffAccess.index({ owner: 1, staff: 1 }, { unique: true, partialFilterExpression: { staff: { $type: 'objectId' } } });
staffAccess.index({ inviteHash: 1 }, { unique: true, sparse: true });
staffAccess.index({ expires: 1 }, { expireAfterSeconds: 0 });
export const StaffAccess = mongoose.model('StaffAccess', staffAccess);

const reminderConsent = new Schema({ owner, phone: { type: String, required: true }, customerId: String, enabled: Boolean }, { timestamps: true });
reminderConsent.index({ owner: 1, phone: 1 }, { unique: true });
reminderConsent.index({ owner: 1, enabled: 1 });
export const ReminderConsent = mongoose.model('ReminderConsent', reminderConsent);

const reminderDelivery = new Schema({
  owner, phone: { type: String, required: true }, slot: { type: String, required: true },
  status: { type: String, enum: ['attempted', 'accepted', 'failed'], required: true },
  messageId: String
}, { timestamps: true });
reminderDelivery.index({ owner: 1, phone: 1, slot: 1 }, { unique: true });
reminderDelivery.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 86400 });
export const ReminderDelivery = mongoose.model('ReminderDelivery', reminderDelivery);

export const WhatsAppLink = mongoose.model('WhatsAppLink', new Schema({
  owner: { type: Schema.Types.ObjectId, required: true, unique: true },
  phone: { type: String, required: true },
  version: { type: Number, required: true },
  linkedAt: Date,
  pairingHash: String,
  pairingExpiresAt: Date,
  draft: {
    type: { type: String }, amount: Number, party: String, target: String,
    clientId: String, code: String, expiresAt: Date
  }
}));

const botReceipt = new Schema({
  owner, messageId: { type: String, required: true }, state: { type: String, required: true },
  reply: String
}, { timestamps: true });
botReceipt.index({ owner: 1, messageId: 1 }, { unique: true });
botReceipt.index({ owner: 1, createdAt: 1 });
botReceipt.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 86400 });
export const WhatsAppBotReceipt = mongoose.model('WhatsAppBotReceipt', botReceipt);
