import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../locales/en.json';
import romanur from '../locales/roman-ur.json';
import ur from '../locales/ur.json';
import pa from '../locales/pa.json';
import sd from '../locales/sd.json';
import ps from '../locales/ps.json';
import bal from '../locales/bal.json';
import skr from '../locales/skr.json';
import brh from '../locales/brh.json';
export const languages = [
  ['ur', 'اردو', 'ur-PK'], ['roman-ur', 'Roman Urdu', 'ur-PK'], ['en', 'English', 'en-PK'],
  ['pa', 'پنجابی', 'pa-PK'], ['sd', 'سنڌي', 'sd-PK'], ['ps', 'پښتو', 'ps-PK'],
  ['bal', 'بلوچی', 'bal-PK'], ['skr', 'سرائیکی', 'skr-PK'], ['brh', 'براہوئی', 'brh-PK']
];
export const rtl = language => !['en', 'roman-ur'].includes(language);
const dictionaries = { en, 'roman-ur': romanur, ur, pa, sd, ps, bal, skr, brh };
i18n.use(initReactI18next).init({
  resources: Object.fromEntries(Object.entries(dictionaries).map(([key, translation]) => [key, { translation }])),
  lng: 'roman-ur',
  fallbackLng: language => ['en', 'roman-ur', 'ur'].includes(language) ? ['en'] : ['ur', 'en'],
  interpolation: { escapeValue: false },
  lowerCaseLng: true,
  initAsync: false
});
export default i18n;
