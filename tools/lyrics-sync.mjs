#!/usr/bin/env node
// StageTracks RU: синхронизация текста песни с вокалом через внешний файл времён.
//
//   node tools/lyrics-sync.mjs export  проект.ltsession [--out папка]
//   node tools/lyrics-sync.mjs apply   проект.ltsession тайминги.(json|lrc|srt|txt) [--out новый.ltsession] [--shift -0.15] [--force]
//   node tools/lyrics-sync.mjs chords  проект.ltsession табулатура.gp5 [--out новый.ltsession] [--offset-bars 0] [--sharps] [--detailed]
//
// Подробности и примеры: docs-stagetracks/ИНСТРУКЦИЯ_СИНХРОНИЗАЦИЯ_ТЕКСТА.md
// Нужен только Node 22.13+ (у вас Node 24). Исходный файл проекта не изменяется.
import fs from 'node:fs';
import path from 'node:path';
import m from 'node:module';
import { fileURLToPath } from 'node:url';

/* ------------------------------------------------------------ аргументы */
const args = process.argv.slice(2);
const command = args[0];
const positional = [];
const flags = {};
for (let i = 1; i < args.length; i += 1) {
  const a = args[i];
  if (a.startsWith('--')) {
    const key = a.slice(2);
    if (['force', 'sharps', 'detailed'].includes(key)) flags[key] = true;
    else { flags[key] = args[i + 1]; i += 1; }
  } else positional.push(a);
}

function fail(message) { console.error('Ошибка: ' + message); process.exit(1); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
const round = (value, digits) => { const k = 10 ** digits; return Math.round(value * k) / k; };

/* --------------------------------------------------- модель из проекта */
function loadProject(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const project = JSON.parse(raw);
  const region = project.regions?.[0];
  if (!region?.chart?.text) fail('в проекте нет текста песни (chart.text)');
  const markers = new Map((project.sectionMarkers ?? []).map((mk) => [mk.id, mk]));
  const bpm = project.bpm;
  // секции текста: «{section: Название}» и строки до следующей секции
  const blocks = region.chart.text.trim().split(/\n(?=\{section:)/);
  const sections = blocks.map((block, index) => {
    const rows = block.split('\n');
    const title = rows[0].replace(/^\{section:\s*/, '').replace(/\}\s*$/, '');
    const lines = rows.slice(1).filter((row) => row.trim() !== '');
    const link = region.chart.links?.[index];
    const marker = link ? markers.get(link.markerId) : undefined;
    return { index, title, lines, link, marker };
  });
  // конец секции = начало следующего маркера части (или конец региона)
  const sectionMarkers = [...markers.values()].sort((a, b) => a.startSeconds - b.startSeconds);
  for (const section of sections) {
    if (!section.marker) { section.start = NaN; section.end = NaN; continue; }
    section.start = section.marker.startSeconds;
    const next = sectionMarkers.find((mk) => mk.startSeconds > section.start + 0.5);
    section.end = next ? next.startSeconds : region.endSeconds;
    section.times = section.link.lineBeats.map((beats) => section.start + (beats * 60) / bpm);
  }
  return { project, region, bpm, sections };
}

function saveProject(project, outFile) {
  fs.writeFileSync(outFile, JSON.stringify(project, null, 2), 'utf8');
}

/* --------------------------------------------------- токены и слоги */
const normalize = (text) =>
  text.toLowerCase().replace(/ё/g, 'е').replace(/\[[^\]]*\]/g, ' ').replace(/[^a-zа-я0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
const syllables = (word) => Math.max(1, (word.match(/[аеёиоуыэюяaeiouy]/gi) ?? []).length);

function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}
// 1 = одинаково, 0 = ничего общего
function similarity(a, b) {
  if (a === b) return 1;
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;
  return Math.max(0, 1 - editDistance(a, b) / longest);
}

/* ------------------------------------- чтение файлов с таймингами */
// Результат: массив слов { text, start, end }
function parseTimeStamp(text) {
  const match = /^(?:(\d+):)?(\d+):(\d+(?:[.,]\d+)?)$/.exec(text.trim());
  if (!match) return NaN;
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3].replace(',', '.'));
}

function spreadWords(text, start, end) {
  const words = text.split(/\s+/).filter(Boolean);
  const weights = words.map((word) => syllables(word));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = start;
  return words.map((word, i) => {
    const length = ((end - start) * weights[i]) / total;
    const result = { text: word, start: cursor, end: cursor + length };
    cursor += length;
    return result;
  });
}

function readTimings(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const ext = path.extname(file).toLowerCase();
  const words = [];
  if (ext === '.json') {
    const data = JSON.parse(raw);
    const segments = data.segments ?? data.result?.segments ?? [];
    let found = false;
    for (const segment of segments) {
      for (const w of segment.words ?? []) {
        if (typeof w.start === 'number' && typeof w.end === 'number') {
          words.push({ text: String(w.word ?? w.text ?? '').trim(), start: w.start, end: w.end });
          found = true;
        }
      }
    }
    if (!found && Array.isArray(data.word_segments)) {
      for (const w of data.word_segments) if (typeof w.start === 'number') words.push({ text: String(w.word).trim(), start: w.start, end: w.end ?? w.start + 0.3 });
      found = words.length > 0;
    }
    if (!found) { // сегменты без слов: разложим слова по сегменту
      for (const segment of segments) words.push(...spreadWords(String(segment.text ?? '').trim(), segment.start, segment.end));
    }
    if (Array.isArray(data) && words.length === 0) { // простой массив {word,start,end}
      for (const w of data) words.push({ text: String(w.word ?? w.text).trim(), start: w.start, end: w.end ?? w.start + 0.3 });
    }
  } else if (ext === '.srt') {
    for (const block of raw.replace(/\r/g, '').split(/\n\n+/)) {
      const rows = block.split('\n').filter(Boolean);
      const timeRow = rows.find((row) => row.includes('-->'));
      if (!timeRow) continue;
      const [a, b] = timeRow.split('-->').map((part) => parseTimeStamp(part));
      const text = rows.slice(rows.indexOf(timeRow) + 1).join(' ');
      if (Number.isFinite(a) && Number.isFinite(b)) words.push(...spreadWords(text, a, b));
    }
  } else if (ext === '.lrc') {
    const rows = raw.replace(/\r/g, '').split('\n');
    const lines = [];
    for (const row of rows) {
      const match = /^\[(\d+:\d+(?:[.,]\d+)?)\](.*)$/.exec(row.trim());
      if (!match) continue;
      const start = parseTimeStamp(match[1]);
      const body = match[2].trim();
      const inline = [...body.matchAll(/<(\d+:\d+(?:[.,]\d+)?)>\s*([^<]+)/g)]; // расширенный LRC: слова
      if (inline.length > 0) {
        for (const w of inline) words.push({ text: w[2].trim(), start: parseTimeStamp(w[1]), end: parseTimeStamp(w[1]) + 0.3 });
      } else if (body) lines.push({ start, body });
    }
    lines.forEach((line, i) => {
      const end = lines[i + 1] ? lines[i + 1].start : line.start + 4;
      words.push(...spreadWords(line.body, line.start, Math.min(end, line.start + 8)));
    });
  } else { // .txt: метки Audacity «начало<TAB>конец<TAB>текст»
    for (const row of raw.replace(/\r/g, '').split('\n')) {
      const cells = row.split('\t');
      if (cells.length < 3) continue;
      const start = Number(cells[0].replace(',', '.'));
      const end = Number(cells[1].replace(',', '.'));
      if (Number.isFinite(start) && Number.isFinite(end) && cells[2].trim()) words.push(...spreadWords(cells[2].trim(), start, end));
    }
  }
  const clean = words.filter((w) => normalize(w.text).length > 0 && Number.isFinite(w.start));
  clean.sort((a, b) => a.start - b.start);
  return clean;
}

/* ------------------------------ сопоставление слов текста и слов ASR */
// Полу-глобальное выравнивание: лишние слова ASR в начале и конце бесплатны,
// пропуск слова текста стоит GAP_TARGET, лишнее слово ASR внутри стоит GAP_ASR.
const GAP_TARGET = 0.9;
const GAP_ASR = 0.45;

function alignSection(targets, asr) {
  const n = targets.length;
  const k = asr.length;
  const INF = 1e9;
  const cost = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(INF));
  const back = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(0));
  for (let j = 0; j <= k; j += 1) cost[0][j] = 0; // ASR-слова до начала текста: бесплатно
  for (let i = 1; i <= n; i += 1) {
    cost[i][0] = cost[i - 1][0] + GAP_TARGET;
    back[i][0] = 1;
    for (let j = 1; j <= k; j += 1) {
      const sim = similarity(targets[i - 1].token, asr[j - 1].token);
      const diag = cost[i - 1][j - 1] + (1 - sim) * 1.4;
      const up = cost[i - 1][j] + GAP_TARGET;
      const left = cost[i][j - 1] + GAP_ASR;
      let best = diag; let move = 0;
      if (up < best) { best = up; move = 1; }
      if (left < best) { best = left; move = 2; }
      cost[i][j] = best;
      back[i][j] = move;
    }
  }
  // лучший конец: любая позиция j в последней строке (хвост ASR бесплатен)
  let bestJ = 0;
  for (let j = 0; j <= k; j += 1) if (cost[n][j] < cost[n][bestJ]) bestJ = j;
  const matchOf = new Array(n).fill(-1);
  let i = n; let j = bestJ;
  while (i > 0) {
    const move = j === 0 ? 1 : back[i][j];
    if (move === 0) { matchOf[i - 1] = j - 1; i -= 1; j -= 1; }
    else if (move === 1) { i -= 1; }
    else { j -= 1; }
  }
  return matchOf;
}

function syncSections(model, asrWords, options) {
  const { sections } = model;
  const rows = [];
  for (const section of sections) {
    if (!section.link) continue;
    const windowStart = section.start - 2.5;
    const windowEnd = section.end + 5;
    const asr = asrWords
      .filter((w) => w.start >= windowStart && w.start <= windowEnd)
      .flatMap((w) => normalize(w.text).map((token) => ({ token, start: w.start, end: w.end })));
    const targets = [];
    section.lines.forEach((line, lineIndex) => {
      for (const token of normalize(line)) targets.push({ token, lineIndex });
    });
    const matchOf = asr.length > 0 && targets.length > 0 ? alignSection(targets, asr) : new Array(targets.length).fill(-1);
    const lineCount = section.lines.length;
    const starts = new Array(lineCount).fill(null);
    const confidence = new Array(lineCount).fill(0);
    const tokensPerLine = new Array(lineCount).fill(0);
    const skipped = new Array(lineCount).fill(0); // слоги слов строки, пропущенных до первого найденного слова
    targets.forEach((target, t) => {
      tokensPerLine[target.lineIndex] += 1;
      const j = matchOf[t];
      const sim = j >= 0 ? similarity(target.token, asr[j].token) : 0;
      if (j < 0 || sim < 0.5) {
        if (starts[target.lineIndex] === null) skipped[target.lineIndex] += syllables(target.token);
        return;
      }
      confidence[target.lineIndex] += sim;
      // начало строки = время первого найденного слова минус время пропущенных перед ним слогов
      if (starts[target.lineIndex] === null) starts[target.lineIndex] = asr[j].start - skipped[target.lineIndex] * 0.28;
    });
    for (let l = 0; l < lineCount; l += 1) confidence[l] = tokensPerLine[l] ? confidence[l] / tokensPerLine[l] : 0;
    rows.push({ section, starts, confidence });
  }
  return rows;
}

function applyToProject(model, rows, options) {
  const { bpm } = model;
  const report = [];
  let changed = 0;
  for (const { section, starts, confidence } of rows) {
    const old = section.times;
    const newBeats = [];
    let previous = -Infinity;
    section.lines.forEach((line, l) => {
      const trust = confidence[l] >= 0.5 || options.force;
      let time = trust && starts[l] !== null ? starts[l] + options.shift : old[l];
      let source = trust && starts[l] !== null ? 'аудио' : 'без изменений';
      if (time < previous + 0.4) { time = Math.max(old[l], previous + 0.4); source += ' (сдвинуто для порядка)'; }
      previous = time;
      let beats = ((time - section.start) * bpm) / 60;
      if (l === 0 && beats < 0) { source += ` (вступление на ${round(-beats * 60 / bpm, 2)} с раньше маркера)`; beats = 0; }
      newBeats.push(round(beats, 2));
      report.push({ section: section.title, line: line, old: round(old[l], 2), time: round(section.start + (newBeats[l] * 60) / bpm, 2), confidence: round(confidence[l], 2), source });
    });
    if (JSON.stringify(newBeats) !== JSON.stringify(section.link.lineBeats)) changed += 1;
    section.link.lineBeats = newBeats;
  }
  return { report, changed };
}

/* ------------------------------------------------------------ команды */
function cmdExport() {
  const file = positional[0]; if (!file) fail('укажите файл проекта .ltsession');
  const model = loadProject(file);
  const outDir = flags.out ?? path.join(path.dirname(file), 'lyrics-sync');
  fs.mkdirSync(outDir, { recursive: true });
  const text = model.sections.map((s) => `# ${s.title}\n${s.lines.join('\n')}`).join('\n\n');
  fs.writeFileSync(path.join(outDir, 'lyrics.txt'), text + '\n', 'utf8');
  const stamp = (seconds) => { const mm = Math.floor(seconds / 60); const ss = seconds - mm * 60; return `[${String(mm).padStart(2, '0')}:${ss.toFixed(2).padStart(5, '0')}]`; };
  const lrc = [];
  for (const s of model.sections) {
    lrc.push(`# ${s.title}`);
    s.lines.forEach((line, l) => lrc.push(`${stamp(s.times[l])}${line}`));
  }
  fs.writeFileSync(path.join(outDir, 'lyrics-current.lrc'), lrc.join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(outDir, 'sections.json'), JSON.stringify(model.sections.map((s) => ({ title: s.title, startSeconds: s.start, endSeconds: s.end, lines: s.lines, currentLineSeconds: s.times.map((t) => round(t, 2)) })), null, 2), 'utf8');
  console.log(`Готово: ${outDir}\n  lyrics.txt          текст по частям (для распознавателя речи или для разметки вручную)\n  lyrics-current.lrc  текущие времена строк в формате LRC\n  sections.json       части, границы и текущие времена (справочно)`);
}

function cmdApply() {
  const [file, timingFile] = positional;
  if (!file || !timingFile) fail('укажите проект .ltsession и файл с таймингами');
  const model = loadProject(file);
  const asr = readTimings(timingFile);
  if (asr.length === 0) fail('в файле таймингов не найдено слов со временем');
  const options = { shift: Number(flags.shift ?? 0), force: Boolean(flags.force) };
  const rows = syncSections(model, asr, options);
  const { report, changed } = applyToProject(model, rows, options);
  const out = flags.out ?? file.replace(/\.ltsession$/i, '') + '.синхронизировано.ltsession';
  saveProject(model.project, out);
  const delta = report.filter((r) => r.source.startsWith('аудио')).map((r) => Math.abs(r.time - r.old));
  const mean = delta.length ? delta.reduce((a, b) => a + b, 0) / delta.length : 0;
  const csv = ['часть;строка;было, с;стало, с;уверенность;источник', ...report.map((r) => [r.section, JSON.stringify(r.line), r.old, r.time, r.confidence, r.source].join(';'))].join('\n');
  fs.writeFileSync(out.replace(/\.ltsession$/i, '') + '.отчёт.csv', '\uFEFF' + csv, 'utf8');
  const fromAudio = report.filter((r) => r.source.startsWith('аудио')).length;
  console.log(`Слов в файле таймингов: ${asr.length}. Строк в тексте: ${report.length}, найдено по аудио: ${fromAudio}, без изменений: ${report.length - fromAudio}.`);
  console.log(`Частей с изменёнными временами: ${changed}. Среднее отличие от прежних времён: ${round(mean, 2)} с.`);
  console.log(`Записано: ${out}\nОтчёт: ${out.replace(/\.ltsession$/i, '')}.отчёт.csv (строки с низкой уверенностью проверьте на слух)`);
}

function loadTabTools() {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'shared', 'src', 'tabs');
  const strip = (file) => m.stripTypeScriptTypes(fs.readFileSync(path.join(dir, file), 'utf8'), { mode: 'strip' }).replace(/^import .*$/mg, '').replace(/^export /mg, '');
  return new Function(strip('gp5.ts') + '\n' + strip('tabLogic.ts') + '\nreturn { parseGp5, buildChordMap, defaultChordTracks };')();
}

function cmdChords() {
  const [file, gpFile] = positional;
  if (!file || !gpFile) fail('укажите проект .ltsession и табулатуру .gp5');
  const model = loadProject(file);
  const tools = loadTabTools();
  const buffer = fs.readFileSync(gpFile);
  const song = tools.parseGp5(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
  const flats = !flags.sharps;
  // По умолчанию простые названия: оттенки (sus4, 7, m7) в такой оценке ненадёжны.
  const simplify = (name) => (flags.detailed ? name : name.replace(/(sus4)$/, '5').replace(/m7$/, 'm').replace(/7$/, ''));
  const map = tools.buildChordMap(song, tools.defaultChordTracks(song), flats).map((labels) => labels.map((label) => ({ ...label, name: simplify(label.name) })));
  const offsetSeconds = Number(flags['offset-bars'] ?? 0) * ((4 * 60) / model.bpm);
  // события смены аккорда: время в секундах песни
  const events = [];
  song.measures.forEach((measure, i) => {
    for (const label of map[i]) {
      events.push({ time: ((measure.startQuarters + label.x * measure.lengthQuarters) * 60) / model.bpm + offsetSeconds, name: label.name });
    }
  });
  events.sort((a, b) => a.time - b.time);
  for (let i = events.length - 1; i > 0; i -= 1) if (events[i].name === events[i - 1].name) events.splice(i, 1);
  const chordAt = (time) => { let current = null; for (const e of events) { if (e.time <= time + 0.05) current = e.name; else break; } return current; };
  const preview = [];
  const blocks = [];
  for (const section of model.sections) {
    const rows = [`{section: ${section.title}}`];
    let lastShown = null;
    section.lines.forEach((line, l) => {
      const start = section.times[l];
      const end = l + 1 < section.lines.length ? section.times[l + 1] : Math.min(section.end, start + 6);
      const words = line.replace(/\[[^\]]*\]/g, '').split(/\s+/).filter(Boolean);
      const weights = words.map((w) => syllables(w));
      const total = weights.reduce((a, b) => a + b, 0) || 1;
      const insertAt = new Map(); // индекс слова -> аккорд
      const first = chordAt(start);
      if (first && first !== lastShown) insertAt.set(0, first);
      let shown = first ?? lastShown;
      for (const e of events) {
        if (e.time <= start + 0.05 || e.time >= end - 0.05 || e.name === shown) continue;
        // слово, которое поётся в момент смены (по слогам, равномерно по строке)
        let acc = 0; let at = words.length - 1;
        for (let w = 0; w < words.length; w += 1) { acc += weights[w]; if (start + ((end - start) * acc) / total > e.time) { at = w; break; } }
        if (!insertAt.has(at)) { insertAt.set(at, e.name); shown = e.name; }
      }
      lastShown = shown;
      rows.push(words.map((w, i) => (insertAt.has(i) ? `[${insertAt.get(i)}]` : '') + w).join(' '));
    });
    preview.push(rows.join('\n'));
    blocks.push(rows.join('\n'));
  }
  model.region.chart.text = blocks.join('\n\n') + '\n';
  const out = flags.out ?? file.replace(/\.ltsession$/i, '') + '.с_аккордами.ltsession';
  saveProject(model.project, out);
  console.log(`Записано: ${out}\nАккорды определены по нотам табулатуры (это оценка), положение внутри строки приблизительное (по слогам).\n\nПредпросмотр:\n${preview.slice(0, 3).join('\n\n')}\n...`);
}

if (command === 'export') cmdExport();
else if (command === 'apply') cmdApply();
else if (command === 'chords') cmdChords();
else {
  console.log('Команды:\n  export проект.ltsession [--out папка]\n  apply  проект.ltsession тайминги.(json|lrc|srt|txt) [--out новый.ltsession] [--shift -0.15] [--force]\n  chords проект.ltsession табулатура.gp5 [--out новый.ltsession] [--offset-bars 0] [--sharps] [--detailed]');
}
