import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { Customer, Supplier, Transaction, User } from './models.js';

const phone = '923000000123';
const prefix = 'aa7096e9-8b87-4a11-8a0f-';
const id = number => prefix + String(number).padStart(12, '0');
await mongoose.connect(process.env.MONGODB_URI);
try {
  await Promise.all([User, Customer, Supplier, Transaction].map(model => model.init()));
  const { _id: owner } = await User.findOneAndUpdate({ phone },
    { $setOnInsert: { pinHash: await bcrypt.hash('4567', 12) } }, { upsert: true, returnDocument: 'after' });
  const stamped = fields => ({ $setOnInsert: fields, $currentDate: { serverUpdatedAt: true } });
  await Customer.updateOne({ owner, clientId: id(1) }, stamped({ name: 'Ali' }), { upsert: true });
  await Supplier.updateOne({ owner, clientId: id(2) }, stamped({ name: 'Ahmed Traders' }), { upsert: true });
  const samples = [
    { type: 'credit_given', party: id(1), amount: 1500 },
    { type: 'payment_received', party: id(1), amount: 500 },
    { type: 'stock_credit', party: id(2), amount: 2500 },
    { type: 'sale', amount: 7500 },
    { type: 'expense', amount: 800 }
  ];
  for (const [index, sample] of samples.entries()) {
    await Transaction.updateOne({ owner, clientId: id(index + 3) },
      stamped({ ...sample, date: new Date() }), { upsert: true });
  }
  console.log('Development account: 03000000123 / 4567');
} finally {
  await mongoose.disconnect();
}
