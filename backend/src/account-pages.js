const safe = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const wrap = (title, body) => '<!doctype html><html lang="en"><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">' +
  '<title>' + safe(title) + ' | Dukaan Khata</title><main><h1>' + safe(title) + '</h1>' + body +
  '<p><a href="/privacy">Privacy policy</a> · <a href="/account-deletion">Delete account</a></p></main></html>';

export function privacyPage(config) {
  const contact = config.supportEmail
    ? '<p>Privacy questions: <a href="mailto:' + safe(config.supportEmail) + '">' + safe(config.supportEmail) + '</a>.</p>' : '';
  const retention = config.backupRetentionDays ? ' If kept in database backups, deleted records expire within ' +
    config.backupRetentionDays + ' days.' : '';
  return wrap('Dukaan Khata privacy policy', '<p>Dukaan Khata stores your shop account phone number and PIN hash, ' +
    'and the names, optional phone numbers, transactions and notes you enter in your ledger.</p>' +
    '<p>Ledger entries are stored on your device and synchronized with the server when you connect. ' +
    'Twilio processes your phone number to send and check verification codes when verification is enabled. If you use voice entry, ' +
    'your device speech service may process your speech on-device or send it to its provider, depending on device settings. ' +
    'Dukaan Khata does not store your audio on its servers.</p>' +
    '<p>If your shop connects WhatsApp Business, Meta supplies new text messages, phone numbers and timestamps. ' +
    'Dukaan Khata stores these details on the server to display them in the shop’s private inbox.</p>' +
    '<p>If you link the shop management bot, the verified phone number links your WhatsApp messages to your ledger. ' +
    'Commands you confirm can create transactions and responses are delivered through Meta.</p>' +
    '<p>If you invite staff, Dukaan Khata records their invitation name and their access to your shop. ' +
    'The owner can see recent ledger changes and the staff name associated with entries they created.</p>' +
    '<p>Only share ledger links or exported files with the people you choose. Anyone with a valid ledger link may read that shared ledger until it expires or is revoked. ' +
    'Files you export and copies already sent to recipients stay under your or their control.</p>' +
    '<p>You can delete your account in Settings or on the <a href="/account-deletion">account deletion page</a>. ' +
    'Deletion removes active server records and revokes share links. Local copies on other devices may remain until those devices reconnect or their app data is cleared.' +
    retention + '</p>' + contact);
}
export function deletionPage(verificationRequired, status = '') {
  const code = verificationRequired
    ? '<label>SMS code <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required></label>'
    : '';
  const phone = '<label>Mobile number <input name="phone" type="tel" autocomplete="tel" required></label>';
  return wrap('Delete your Dukaan Khata account', (status ? '<p role="status">' + safe(status) + '</p>' : '') +
    '<p>This permanently deletes your account, customer and supplier records, transactions, and shared links.</p>' +
    (verificationRequired ? '<form method="post" action="/account-deletion/code"><p>' + phone +
      ' <button type="submit">Send SMS code</button></p></form>' : '') +
    '<form method="post" action="/account-deletion"><p>' + phone + '</p>' +
    '<p><label>PIN <input name="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password" required></label> ' + code + '</p>' +
    '<p><label><input type="checkbox" name="confirm" value="yes" required> I want to permanently delete my account.</label></p>' +
    '<button type="submit">Delete my account</button></form>');
}
export const accountDeletedPage = () => wrap('Account deleted', '<p>Your account, ledger data and shared links have been removed.</p>');
