import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVoice } from '../src/voice.js';
test('recognizes the requested Roman and Urdu entry patterns', () => {
  assert.deepEqual(parseVoice('Ali ne 500 ka saman liya', ['Ali']), { name: 'Ali', amount: 500 });
  assert.deepEqual(parseVoice('علی نے ۵۰۰ کا سامان لیا'), { name: 'علی', amount: 500 });
  assert.deepEqual(parseVoice('علی نے دو ہزار پانچ سو روپے'), { name: 'علی', amount: 2500 });
  assert.deepEqual(parseVoice('علی نے اٹھائیس ہزار اڑتالیس روپے'), { name: 'علی', amount: 28048 });
});
test('handles grouping and empty speech', () => {
  assert.deepEqual(parseVoice('Ahmad ۲٬۵۰۰'), { name: 'ahmad', amount: 2500 });
  assert.deepEqual(parseVoice('Ali five hundred and fifty', ['Ali']), { name: 'Ali', amount: 550 });
  assert.deepEqual(parseVoice('Ali twenty-five', ['Ali']), { name: 'Ali', amount: 25 });
  assert.deepEqual(parseVoice('Ali 500.50'), { name: '', amount: null });
  assert.deepEqual(parseVoice('Ali'), { name: '', amount: null });
});
