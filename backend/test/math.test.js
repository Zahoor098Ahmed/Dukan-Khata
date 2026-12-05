import assert from 'node:assert/strict';
import test from 'node:test';
import { delta, localReport, normalizePhone } from '../src/math.js';

test('credit increases balance and payments reduce it for either ledger', () => {
  for (const [credit, payment] of [['credit_given', 'payment_received'], ['stock_credit', 'payment_made']]) {
    assert.equal(delta(credit, 500) + delta(payment, 200), 300);
  }
});
test('monthly estimate includes credit sales once and follows Pakistan month boundaries', () => {
  const date = '2026-01-31T19:00:00.000Z';
  const entries = [
    ['credit_given', 500, date], ['payment_received', 100, date], ['sale', 1000, date],
    ['stock_credit', 300, date], ['cash_stock', 200, date], ['expense', 50, date],
    ['sale', 800, '2026-01-31T18:59:59.000Z']
  ].map(([type, amount, date]) => ({ type, amount, date }));
  assert.deepEqual(localReport(entries, '2026-02'), {
    stock: 500, sales: 1500, expenses: 50, profit: 950, receivable: 400, payable: 300, net: 100
  });
});
test('Pakistani phone numbers accept both Arabic and Urdu digits', () => {
  assert.equal(normalizePhone('۰۳٠٠-۱۲۳۴۵۶۷'), '923001234567');
});
