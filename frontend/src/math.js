const signals = {
  credit_given: ['receivable', 1], payment_received: ['receivable', -1],
  stock_credit: ['payable', 1], payment_made: ['payable', -1]
};
export const partyType = type =>
  signals[type]?.[0] === 'receivable' ? 'customers' : signals[type]?.[0] === 'payable' ? 'suppliers' : null;

export function delta(type, amount) {
  return (signals[type]?.[1] ?? 0) * amount;
}
export function hasCustomerDues(entries) {
  const balances = new Map();
  for (const { type, amount, party } of entries) {
    if (partyType(type) === 'customers' && party) {
      balances.set(party, (balances.get(party) || 0) + delta(type, amount));
    }
  }
  for (const balance of balances.values()) if (balance > 0) return true;
  return false;
}
export function monthly(totals, period) {
  const receivable = (totals.credit_given || 0) - (totals.payment_received || 0);
  const payable = (totals.stock_credit || 0) - (totals.payment_made || 0);
  const stock = (period.stock_credit || 0) + (period.cash_stock || 0);
  const sales = (period.sale || 0) + (period.credit_given || 0);
  const expenses = period.expense || 0;
  return { stock, sales, expenses, profit: sales - stock - expenses,
    receivable, payable, net: receivable - payable };
}
export function monthKey(date = new Date()) {
  return new Date(new Date(date).getTime() + 5 * 3600000).toISOString().slice(0, 7);
}
export function localReport(entries, month) {
  const totals = {}, period = {};
  for (const { type, amount, date } of entries) {
    totals[type] = (totals[type] || 0) + amount;
    if (monthKey(date) === month) period[type] = (period[type] || 0) + amount;
  }
  return monthly(totals, period);
}
export function digits(value) {
  return String(value).replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16));
}
export function normalizePhone(value) {
  return digits(value).replace(/[\s()+-]/g, '').replace(/^0092/, '92').replace(/^03/, '923');
}
export function isOptionalPhoneValid(value) {
  return value.trim() === '' || /^923\d{9}$/.test(normalizePhone(value));
}
export const money = value => 'Rs ' + new Intl.NumberFormat('en-PK').format(value);
