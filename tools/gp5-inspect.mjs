// Показывает дорожки и такты файла Guitar Pro 5 (.gp5), используя тот же разбор, что и пульт.
// Запуск из корня проекта:  node tools/gp5-inspect.mjs путь/к/файлу.gp5
import fs from 'node:fs';
import m from 'node:module';
const file = process.argv[2];
if (!file) { console.log('Укажите файл .gp5'); process.exit(1); }
const src = m.stripTypeScriptTypes(fs.readFileSync('packages/shared/src/tabs/gp5.ts', 'utf8'), { mode: 'strip' }).replace(/^export /mg, '');
const { parseGp5 } = new Function(src + '\nreturn { parseGp5 };')();
const buf = fs.readFileSync(file);
const song = parseGp5(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
console.log(`"${song.title}" темп ${song.tempo}, тактов ${song.measures.length}, дорожек ${song.tracks.length}`);
for (const t of song.tracks) {
  const notes = t.measures.reduce((a, bs) => a + bs.reduce((x, b) => x + b.notes.length, 0), 0);
  console.log(` ${t.index + 1}. ${t.name}  ${t.isPercussion ? 'ударные' : t.stringCount + ' струн, строй ' + t.tuning.join(',')}  нот: ${notes}`);
}
