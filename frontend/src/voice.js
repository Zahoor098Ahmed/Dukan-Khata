import { digits } from './math.js';

const groups = [
  ['صفر', 'sifar', 'zero'], ['ایک', 'اک', 'aik', 'ek', 'one'], ['دو', 'do', 'two'], ['تین', 'teen', 'three'],
  ['چار', 'char', 'chaar', 'four'], ['پانچ', 'paanch', 'panch', 'five'], ['چھ', 'chhe', 'che', 'six'],
  ['سات', 'saat', 'seven'], ['آٹھ', 'aath', 'eight'], ['نو', 'nau', 'nine'], ['دس', 'das', 'ten'],
  ['گیارہ', 'gyarah', 'eleven'], ['بارہ', 'barah', 'twelve'], ['تیرہ', 'terah'], ['چودہ', 'chaudah'],
  ['پندرہ', 'pandrah'], ['سولہ', 'solah'], ['سترہ', 'satrah'], ['اٹھارہ', 'atharah'], ['انیس', 'unees']
];
const numbers = new Map(groups.flatMap((words, value) => words.map(word => [word, value])));
[
  'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'
].forEach((word, index) => numbers.set(word, (index + 2) * 10));
[
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'
].forEach((word, index) => numbers.set(word, index + 13));
const urduTens = [
  'بیس اکیس بائیس تئیس چوبیس پچیس چھبیس ستائیس اٹھائیس انتیس',
  'تیس اکتیس بتیس تینتیس چونتیس پینتیس چھتیس سینتیس اڑتیس انتالیس',
  'چالیس اکتالیس بیالیس تینتالیس چوالیس پینتالیس چھیالیس سینتالیس اڑتالیس انچاس',
  'پچاس اکیاون باون ترپن چوّن پچپن چھپن ستاون اٹھاون انسٹھ',
  'ساٹھ اکسٹھ باسٹھ تریسٹھ چونسٹھ پینسٹھ چھیاسٹھ سڑسٹھ اڑسٹھ انہتر',
  'ستر اکہتر بہتر تہتر چوہتر پچھتر چھہتر ستتر اٹھہتر اناسی',
  'اسی اکیاسی بیاسی تراسی چوراسی پچاسی چھیاسی ستاسی اٹھاسی نواسی',
  'نوے اکانوے بانوے ترانوے چورانوے پچانوے چھیانوے ستانوے اٹھانوے ننانوے'
];
urduTens.join(' ').split(' ').forEach((word, index) => numbers.set(word, index + 20));
numbers.set('چون', 54);
for (const [value, words] of [
  [20, ['بیس', 'bees']], [25, ['پچیس', 'pachees']], [30, ['تیس', 'tees']], [40, ['چالیس', 'chalees']],
  [50, ['پچاس', 'pachas']], [60, ['ساٹھ', 'saath']], [70, ['ستر', 'sattar']],
  [75, ['پچھتر', 'pachattar']], [80, ['اسی', 'assi']], [90, ['نوے', 'nabbay']]
]) for (const word of words) numbers.set(word, value);
const scales = new Map([
  ['سو', 100], ['sau', 100], ['so', 100], ['hundred', 100], ['ہزار', 1000], ['hazaar', 1000],
  ['hazar', 1000], ['thousand', 1000], ['لاکھ', 100000], ['lakh', 100000]
]);
const stopWords = new Set(['نے', 'ne', 'کو', 'ko', 'کا', 'ka', 'کے', 'ke', 'روپے', 'rs', 'rupees', 'rupay', 'rupaye']);

export function parseVoice(transcript, candidates = []) {
  const text = digits(transcript).toLowerCase();
  if (/\d[.٫]\d/.test(text)) return { name: '', amount: null };
  const tokens = text.replace(/(?<=\d)[,٬](?=\d)/g, '').match(/[\p{L}\p{M}\d]+/gu) || [];
  const numeric = token => /^\d+$/.test(token) || numbers.has(token) || scales.has(token);
  const start = tokens.findIndex(numeric);
  if (start === -1) return { name: '', amount: null };
  let amount = 0, group = 0, sawValue = false;
  for (let index = start; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === 'and' && scales.has(tokens[index - 1]) && numeric(tokens[index + 1])) continue;
    if (!numeric(token)) break;
    const scale = scales.get(token);
    if (scale === 100) {
      group = (sawValue ? group : 1) * scale;
      sawValue = true;
    } else if (scale) {
      amount += (sawValue ? group : 1) * scale;
      group = 0;
      sawValue = false;
    } else {
      group += numbers.get(token) ?? Number(token);
      sawValue = true;
    }
  }
  amount += group;
  const name = tokens.slice(0, start).filter(token => !stopWords.has(token)).join(' ');
  const match = candidates.find(candidate => candidate.toLowerCase() === name);
  return { name: match || name, amount: Number.isSafeInteger(amount) && amount > 0 ? amount : null };
}
