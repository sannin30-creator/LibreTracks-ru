// Проверка русского перевода StageTracks RU против английского оригинала.
// Начиная с LibreTracks 1.19.0 тексты лежат в JSON-файлах (по одному на язык).
// Запуск из корня проекта (нужен Node 20 или новее):
//   node tools/ru-i18n-check.mjs
//   LIST=1 node tools/ru-i18n-check.mjs              показать непереведённые ключи вместе с английским текстом
//   LIST=transport. node tools/ru-i18n-check.mjs     то же, только ключи с этим началом
// Что проверяет (для основной программы, пульта и эквалайзера):
//   - какие английские тексты ещё не переведены (после обновления автора);
//   - нет ли в ru.json ключей, которых нет в en.json (автор их удалил или переименовал);
//   - совпадают ли плейсхолдеры {{name}} (и {n} в пульте);
//   - у множественного числа есть все четыре формы one/few/many/other;
//   - нет пустых строк.
// Код выхода 1, если есть ошибки (непереведённое показывается как предупреждение).
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const SETS = [
  { name: 'программа', dir: 'apps/desktop/src/locales' },
  { name: 'пульт', dir: 'apps/remote/src/locales' },
  { name: 'эквалайзер', dir: 'packages/shared/src/eq/locales' },
];
const LIST = process.env.LIST;
const PLURAL = /_(zero|one|two|few|many|other)$/;
const FORMS = ['one', 'few', 'many', 'other'];

const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const flat = (o, p = '', out = {}) => {
  for (const [k, v] of Object.entries(o)) {
    const kk = p ? p + '.' + k : k;
    if (v && typeof v === 'object') flat(v, kk, out);
    else out[kk] = v;
  }
  return out;
};
const stem = (k) => k.replace(PLURAL, '');
const holderSet = (s) => new Set([...String(s).matchAll(/\{\{(\w+)\}\}|\{(\w+)\}/g)].map((m) => m[1] || m[2]));
const holders = (s) => [...holderSet(s)].sort().join(',');

let errors = 0;
let warnings = 0;
for (const set of SETS) {
  const dir = path.join(root, set.dir);
  if (!fs.existsSync(path.join(dir, 'en.json'))) {
    console.log(`[${set.name}] нет ${set.dir}/en.json, пропуск`);
    continue;
  }
  const en = flat(read(path.join(dir, 'en.json')));
  const ruPath = path.join(dir, 'ru.json');
  if (!fs.existsSync(ruPath)) {
    console.log(`[${set.name}] НЕТ ru.json`);
    errors++;
    continue;
  }
  const ru = flat(read(ruPath));
  const enStems = new Map();
  for (const [k, v] of Object.entries(en)) if (!enStems.has(stem(k))) enStems.set(stem(k), { key: k, value: v });
  const ruStems = new Map();
  for (const [k, v] of Object.entries(ru)) (ruStems.get(stem(k)) ?? ruStems.set(stem(k), {}).get(stem(k)))[k] = v;

  const missing = [...enStems.keys()].filter((s) => !ruStems.has(s));
  const unknown = [...ruStems.keys()].filter((s) => !enStems.has(s));
  const empty = Object.entries(ru).filter(([, v]) => typeof v === 'string' && v.trim() === '').map(([k]) => k);
  const badPlaceholders = [];
  const badPlurals = [];
  for (const [s, forms] of ruStems) {
    const e = enStems.get(s);
    if (!e) continue;
    const isPlural = Object.keys(en).some((k) => stem(k) === s && PLURAL.test(k));
    if (isPlural) {
      for (const f of FORMS) if (!(`${s}_${f}` in forms)) badPlurals.push(`${s}_${f}`);
    }
    const enForms = Object.keys(en).filter((k) => stem(k) === s).map((k) => en[k]);
    const allowed = new Set(enForms.flatMap((v) => [...holderSet(v)]));
    const required = isPlural ? new Set() : holderSet(e.value);
    for (const [k, v] of Object.entries(forms)) {
      const got = holderSet(v);
      const extra = [...got].filter((x) => !allowed.has(x));
      const lost = [...required].filter((x) => !got.has(x));
      if (extra.length || lost.length) {
        badPlaceholders.push(`${k}: ожидается {${[...allowed].sort()}}, в переводе {${[...got].sort()}}`);
      }
    }
  }
  console.log(`\n[${set.name}] английских текстов: ${enStems.size}, переведено: ${enStems.size - missing.length}`);
  if (missing.length) {
    warnings += missing.length;
    console.log(`  НЕ ПЕРЕВЕДЕНО: ${missing.length} (в программе пока показывается по-английски)`);
    if (LIST) {
      for (const s of missing.filter((k) => LIST === '1' || k.startsWith(LIST))) {
        console.log(`    ${s} => ${enStems.get(s).value}`);
      }
    } else {
      const tops = {};
      for (const s of missing) tops[s.split('.')[0]] = (tops[s.split('.')[0]] || 0) + 1;
      console.log('    по разделам: ' + Object.entries(tops).map(([k, n]) => `${k}:${n}`).join(' '));
      console.log('    (LIST=1 покажет сами ключи и английский текст)');
    }
  }
  const report = (title, arr) => {
    if (!arr.length) return;
    errors += arr.length;
    console.log(`  ${title}: ${arr.length}`);
    arr.slice(0, 15).forEach((x) => console.log('    ' + x));
  };
  report('ЛИШНИЕ ключи (нет в en.json, удалить)', unknown);
  report('ПУСТЫЕ строки', empty);
  report('НЕ ТА ФОРМА плейсхолдеров', badPlaceholders);
  report('НЕ ХВАТАЕТ форм множественного числа', badPlurals);
}
console.log(errors ? `\nОШИБОК: ${errors}` : `\nОшибок нет.${warnings ? ` Непереведённых: ${warnings}.` : ' Перевод полный.'}`);
process.exit(errors ? 1 : 0);
