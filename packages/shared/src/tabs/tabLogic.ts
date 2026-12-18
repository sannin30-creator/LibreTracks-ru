/**
 * Pure logic of the tablature widget: time -> bar mapping, what to draw for a
 * bar, drum lanes, and (de)serialisation of a parsed tab for localStorage.
 * No React, no DOM: testable with plain Node.
 */
import type { TabBeat, TabMeasure, TabNote, TabSong, TabTrack } from "./gp5";

export const TAB_SCHEMA_VERSION = 1;

/* ---------------------------------------------------------------- time map */

/** Resolution of the cumulative quarter-note table, in seconds. */
export const QUARTER_STEP_SECONDS = 0.05;

/**
 * Cumulative quarter notes elapsed since `fromSeconds`, sampled every
 * QUARTER_STEP_SECONDS up to `toSeconds`. `bpmAt` receives timeline seconds,
 * so tempo changes (and varispeed) of the project are followed.
 */
export function buildQuarterTable(
  bpmAt: (seconds: number) => number,
  fromSeconds: number,
  toSeconds: number,
): Float64Array {
  const steps = Math.max(1, Math.ceil((toSeconds - fromSeconds) / QUARTER_STEP_SECONDS) + 1);
  const table = new Float64Array(steps + 1);
  for (let i = 1; i <= steps; i += 1) {
    const middle = fromSeconds + (i - 0.5) * QUARTER_STEP_SECONDS;
    const bpm = bpmAt(middle);
    const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
    table[i] = table[i - 1] + (QUARTER_STEP_SECONDS * safeBpm) / 60;
  }
  return table;
}

/** Quarter notes since the start of the song for a position (seconds). */
export function quartersAt(
  table: Float64Array,
  fromSeconds: number,
  positionSeconds: number,
  bpmAtStart: number,
): number {
  const offset = positionSeconds - fromSeconds;
  if (offset <= 0) return (offset * bpmAtStart) / 60; // negative: before the song
  const exact = offset / QUARTER_STEP_SECONDS;
  const index = Math.floor(exact);
  if (index >= table.length - 1) {
    return table[table.length - 1] + ((exact - (table.length - 1)) * QUARTER_STEP_SECONDS * bpmAtStart) / 60;
  }
  const fraction = exact - index;
  return table[index] + (table[index + 1] - table[index]) * fraction;
}

export type TabPosition = {
  /** Zero-based measure index (may be < 0 before the tab, >= length after). */
  measureIndex: number;
  /** 0..1 inside that measure. */
  fraction: number;
};

/** Which bar of the tab a number of quarter notes falls in, shifted by whole bars. */
export function positionInTab(
  measures: readonly TabMeasure[],
  quarters: number,
  shiftBars: number,
): TabPosition {
  if (measures.length === 0) return { measureIndex: 0, fraction: 0 };
  // A hair of tolerance: the quarter table accumulates float error, and a
  // position exactly on a bar line must count as the NEW bar.
  quarters += 1e-6;
  const last = measures[measures.length - 1];
  const end = last.startQuarters + last.lengthQuarters;
  let measureIndex: number;
  let fraction: number;
  if (quarters < 0) {
    measureIndex = -1;
    fraction = 0;
  } else if (quarters >= end) {
    measureIndex = measures.length;
    fraction = 0;
  } else {
    // Binary search for the last measure starting at or before `quarters`.
    let low = 0;
    let high = measures.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (measures[middle].startQuarters <= quarters) low = middle;
      else high = middle - 1;
    }
    measureIndex = low;
    const measure = measures[low];
    fraction = Math.min(1, Math.max(0, (quarters - measure.startQuarters) / measure.lengthQuarters));
  }
  return { measureIndex: measureIndex + shiftBars, fraction };
}

/* -------------------------------------------------------------- what to draw */

export type DrawnNote = {
  /** 0..1 across the bar. */
  x: number;
  /** Row from the top, 0-based (guitar: 0 = highest string). */
  row: number;
  label: string;
  tied: boolean;
  /** Moved an octave by re-tuning. */
  shifted?: boolean;
};

export const DRUM_LANES = ["C", "R", "H", "S", "T", "K"] as const;
export type DrumLane = (typeof DRUM_LANES)[number];

/** General MIDI drum note -> lane of the drum chart. */
export function drumLane(midiNote: number): DrumLane | null {
  switch (midiNote) {
    case 35:
    case 36:
      return "K";
    case 37:
    case 38:
    case 39:
    case 40:
      return "S";
    case 41:
    case 43:
    case 45:
    case 47:
    case 48:
    case 50:
      return "T";
    case 42:
    case 44:
    case 46:
      return "H";
    case 49:
    case 52:
    case 55:
    case 57:
      return "C";
    case 51:
    case 53:
    case 59:
      return "R";
    default:
      return null;
  }
}

export function noteLabel(note: TabNote): string {
  if (note.dead) return "x";
  if (note.tied) return "(" + note.fret + ")";
  return String(note.fret);
}

/** Notes of one bar of one track, ready to place on a staff. */
export function drawMeasure(track: TabTrack, measureIndex: number, measure: TabMeasure): DrawnNote[] {
  const beats: TabBeat[] | undefined = track.measures[measureIndex];
  if (!beats) return [];
  const drawn: DrawnNote[] = [];
  for (const beat of beats) {
    if (beat.rest || beat.notes.length === 0) continue;
    const x = Math.min(1, Math.max(0, beat.start / measure.lengthQuarters));
    for (const note of beat.notes) {
      if (track.isPercussion) {
        const lane = drumLane(note.fret);
        if (lane === null) continue;
        drawn.push({ x, row: DRUM_LANES.indexOf(lane), label: "●", tied: false });
      } else {
        drawn.push({ x, row: note.string - 1, label: noteLabel(note), tied: note.tied, shifted: note.shifted });
      }
    }
  }
  return drawn;
}

/** The first track that is not drums, used when the player has not chosen one. */
export function defaultTrackIndex(song: TabSong): number {
  const index = song.tracks.findIndex((track) => !track.isPercussion && track.stringCount > 0);
  return index >= 0 ? index : 0;
}

/* ------------------------------------------------------------- persistence */

type PackedNote = [number, number, number]; // string, fret, flags (1 tied, 2 dead)
type PackedBeat = [number, number, PackedNote[]]; // start, length, notes

type PackedTab = {
  v: number;
  title: string;
  artist: string;
  tempo: number;
  measures: [number, number, number, number][]; // startQuarters, numerator, denominator, length
  tracks: {
    name: string;
    perc: boolean;
    strings: number;
    tuning: number[];
    capo: number;
    bars: PackedBeat[][];
  }[];
};

/** Compact form: rests are dropped, notes are tuples. Keeps localStorage small. */
export function packTab(song: TabSong): string {
  const packed: PackedTab = {
    v: TAB_SCHEMA_VERSION,
    title: song.title,
    artist: song.artist,
    tempo: song.tempo,
    measures: song.measures.map((m) => [m.startQuarters, m.numerator, m.denominator, m.lengthQuarters]),
    tracks: song.tracks.map((track) => ({
      name: track.name,
      perc: track.isPercussion,
      strings: track.stringCount,
      tuning: track.tuning,
      capo: track.capo,
      bars: track.measures.map((beats) =>
        beats
          .filter((beat) => !beat.rest && beat.notes.length > 0)
          .map(
            (beat): PackedBeat => [
              Math.round(beat.start * 1000) / 1000,
              Math.round(beat.length * 1000) / 1000,
              beat.notes.map((n): PackedNote => [n.string, n.fret, (n.tied ? 1 : 0) | (n.dead ? 2 : 0)]),
            ],
          ),
      ),
    })),
  };
  return JSON.stringify(packed);
}

export function unpackTab(text: string): TabSong | null {
  try {
    const raw = JSON.parse(text) as PackedTab;
    if (!raw || raw.v !== TAB_SCHEMA_VERSION || !Array.isArray(raw.measures) || !Array.isArray(raw.tracks)) {
      return null;
    }
    const measures: TabMeasure[] = raw.measures.map((m, index) => ({
      number: index + 1,
      startQuarters: m[0],
      numerator: m[1],
      denominator: m[2],
      lengthQuarters: m[3],
    }));
    const tracks: TabTrack[] = raw.tracks.map((t, index) => ({
      index,
      name: t.name,
      isPercussion: t.perc,
      stringCount: t.strings,
      tuning: t.tuning,
      capo: t.capo,
      measures: t.bars.map((beats) =>
        beats.map(
          (beat): TabBeat => ({
            start: beat[0],
            length: beat[1],
            rest: false,
            notes: beat[2].map(
              (n): TabNote => ({ string: n[0], fret: n[1], tied: (n[2] & 1) !== 0, dead: (n[2] & 2) !== 0 }),
            ),
          }),
        ),
      ),
    }));
    return { title: raw.title, artist: raw.artist, version: "stored", tempo: raw.tempo, measures, tracks };
  } catch {
    return null;
  }
}

/* ---------------------------------------------------- pitch, tuning, notes */

export const MAX_FRET = 24;

const SHARP_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLAT_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];

export function noteName(midi: number, flats: boolean, withOctave = false): string {
  const names = flats ? FLAT_NAMES : SHARP_NAMES;
  const name = names[((midi % 12) + 12) % 12];
  return withOctave ? name + (Math.floor(midi / 12) - 1) : name;
}

/** Sounding pitch (MIDI) of a note: open string + capo + fret. */
export function pitchOf(track: TabTrack, note: TabNote, tuning: readonly number[] = track.tuning): number {
  const open = tuning[note.string - 1];
  return (open ?? 0) + track.capo + note.fret;
}

export type TuningPreset = { id: string; label: string; tuning: number[] };

/** Strings are listed from the highest (string 1) to the lowest, as in Guitar Pro. */
export const TUNING_PRESETS: readonly TuningPreset[] = [
  { id: "guitar6", label: "Guitar 6: E A D G B E", tuning: [64, 59, 55, 50, 45, 40] },
  { id: "dropD", label: "Guitar 6: Drop D", tuning: [64, 59, 55, 50, 45, 38] },
  { id: "halfDown", label: "Guitar 6: E♭ (half step down)", tuning: [63, 58, 54, 49, 44, 39] },
  { id: "dadgad", label: "Guitar 6: DADGAD", tuning: [62, 57, 55, 50, 45, 38] },
  { id: "guitar7", label: "Guitar 7: B E A D G B E", tuning: [64, 59, 55, 50, 45, 40, 35] },
  { id: "bass4", label: "Bass 4: E A D G", tuning: [43, 38, 33, 28] },
  { id: "bass5", label: "Bass 5: B E A D G", tuning: [43, 38, 33, 28, 23] },
  { id: "bass4drop", label: "Bass 4: Drop D", tuning: [43, 38, 33, 26] },
  { id: "ukulele", label: "Ukulele: A E C G", tuning: [69, 64, 60, 67] },
];

/**
 * Re-fret a track for other strings. Every note keeps its sounding pitch; if
 * the new strings cannot play it (a low B on a 4-string bass) it is moved an
 * octave and marked `shifted`. The string closest to the original one wins,
 * so the hand stays in the same area of the neck.
 */
export function retuneTrack(track: TabTrack, tuning: readonly number[]): TabTrack {
  const strings = tuning.length;
  if (strings === 0) return track;
  const lowestPlayable = Math.min(...tuning) + 0;
  const highestPlayable = Math.max(...tuning) + MAX_FRET;
  const measures = track.measures.map((beats) =>
    beats.map((beat) => {
      const seen = new Set<string>();
      const notes: TabNote[] = [];
      for (const note of beat.notes) {
        if (note.dead) {
          notes.push({ ...note, string: Math.min(note.string, strings) });
          continue;
        }
        let pitch = pitchOf(track, note);
        let shifted = false;
        while (pitch < lowestPlayable) {
          pitch += 12;
          shifted = true;
        }
        while (pitch > highestPlayable) {
          pitch -= 12;
          shifted = true;
        }
        const wanted = Math.min(note.string, strings); // 1-based, clamped
        let best = -1;
        let bestCost = Infinity;
        for (let s = 0; s < strings; s += 1) {
          const fret = pitch - tuning[s];
          if (fret < 0 || fret > MAX_FRET) continue;
          const cost = Math.abs(s + 1 - wanted) * 3 + fret * 0.15;
          if (cost < bestCost) {
            bestCost = cost;
            best = s;
          }
        }
        if (best < 0) continue;
        const key = best + ":" + (pitch - tuning[best]);
        if (seen.has(key)) continue;
        seen.add(key);
        notes.push({ string: best + 1, fret: pitch - tuning[best], tied: note.tied, dead: false, shifted });
      }
      return { ...beat, notes };
    }),
  );
  return { ...track, stringCount: strings, tuning: [...tuning], capo: 0, measures };
}

/* -------------------------------------------------------- standard notation */

export type StaffNote = {
  x: number;
  /** Diatonic steps above the bottom line of the staff (can be negative / above the top). */
  step: number;
  accidental: "" | "♯" | "♭";
  /** Quarter notes; >= 2 draws a hollow head, < 4 a stem. */
  length: number;
};

const NATURAL_STEPS = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6]; // letter index (C D E F G A B) per semitone, sharp spelling
const FLAT_STEPS = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
const ACCIDENTAL_SHARP = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const ACCIDENTAL_FLAT = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];

export type Clef = "treble" | "bass";

/** Bass clef for low instruments (lowest string below E2), otherwise treble. */
export function clefFor(track: TabTrack): Clef {
  const lowest = Math.min(...track.tuning, 200);
  return lowest < 40 && track.stringCount <= 5 ? "bass" : "treble";
}

/**
 * Written pitch is an octave above sounding pitch for guitar and bass.
 * Bottom line of the treble staff is E4 (MIDI 64), of the bass staff G2 (MIDI 43).
 */
export function staffStep(midi: number, clef: Clef, flats: boolean): { step: number; accidental: "" | "♯" | "♭" } {
  const written = midi + 12;
  const octave = Math.floor(written / 12);
  const semitone = ((written % 12) + 12) % 12;
  const letter = flats ? FLAT_STEPS[semitone] : NATURAL_STEPS[semitone];
  const accidental = (flats ? ACCIDENTAL_FLAT : ACCIDENTAL_SHARP)[semitone] ? (flats ? "♭" : "♯") : "";
  const absolute = octave * 7 + letter; // diatonic number, C0 = 0
  const bottom = clef === "treble" ? 4 * 7 + 2 : 2 * 7 + 4; // E4, G2
  return { step: absolute - bottom, accidental };
}

export function drawStaff(
  track: TabTrack,
  measureIndex: number,
  measure: TabMeasure,
  flats: boolean,
): StaffNote[] {
  const beats = track.measures[measureIndex];
  if (!beats) return [];
  const clef = clefFor(track);
  const out: StaffNote[] = [];
  for (const beat of beats) {
    if (beat.rest || beat.notes.length === 0) continue;
    const x = Math.min(1, Math.max(0, beat.start / measure.lengthQuarters));
    for (const note of beat.notes) {
      if (note.dead) continue;
      const { step, accidental } = staffStep(pitchOf(track, note), clef, flats);
      out.push({ x, step, accidental, length: beat.length });
    }
  }
  return out;
}

/* -------------------------------------------------------------------- chords */

type ChordShape = { suffix: string; intervals: number[]; cost: number };

// Deliberately short: a wrong exotic name is worse than a plain one.
const CHORD_SHAPES: readonly ChordShape[] = [
  { suffix: "", intervals: [0, 4, 7], cost: 0 },
  { suffix: "m", intervals: [0, 3, 7], cost: 0 },
  { suffix: "5", intervals: [0, 7], cost: 0.05 },
  { suffix: "7", intervals: [0, 4, 7, 10], cost: 0.12 },
  { suffix: "m7", intervals: [0, 3, 7, 10], cost: 0.12 },
  { suffix: "sus4", intervals: [0, 5, 7], cost: 0.15 },
];

export type ChordLabel = { x: number; name: string };

/** Name a set of weighted pitch classes (index 0..11); the lowest note is the favoured root. */
export function nameChord(
  weights: readonly number[],
  bassPitchClass: number,
  flats: boolean,
): { name: string; score: number } | null {
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  let best: { name: string; score: number } | null = null;
  for (let root = 0; root < 12; root += 1) {
    if (weights[root] <= 0) continue; // the root must actually sound
    for (const shape of CHORD_SHAPES) {
      let inside = 0;
      for (const interval of shape.intervals) inside += weights[(root + interval) % 12];
      const outside = total - inside;
      const missing = shape.intervals.filter((i) => weights[(root + i) % 12] <= 0).length;
      let score = (inside - 0.9 * outside) / total - 0.15 * missing - shape.cost;
      if (root === bassPitchClass) score += 0.3;
      if (!best || score > best.score) best = { name: noteName(root, flats) + shape.suffix, score };
    }
  }
  return best && best.score > 0.35 ? best : null;
}

function pieceChord(
  song: TabSong,
  trackIndexes: readonly number[],
  measureIndex: number,
  from: number,
  to: number,
  flats: boolean,
): { name: string; score: number } | null {
  const weights = new Array<number>(12).fill(0);
  let bass = 200;
  let bassClass = -1;
  for (const index of trackIndexes) {
    const track = song.tracks[index];
    if (!track || track.isPercussion) continue;
    for (const beat of track.measures[measureIndex] ?? []) {
      if (beat.rest || beat.start >= to || beat.start + beat.length <= from) continue;
      const overlap = Math.min(to, beat.start + beat.length) - Math.max(from, beat.start);
      for (const note of beat.notes) {
        if (note.dead) continue;
        const pitch = pitchOf(track, note);
        const cls = ((pitch % 12) + 12) % 12;
        weights[cls] += overlap * (pitch < 55 ? 1.5 : 1);
        if (pitch < bass) {
          bass = pitch;
          bassClass = cls;
        }
      }
    }
  }
  return nameChord(weights, bassClass, flats);
}

/** Tracks used for chord guessing when the player has not chosen: pitched tracks with at most 6 strings. */
export function defaultChordTracks(song: TabSong): number[] {
  const picked = song.tracks.filter((t) => !t.isPercussion && t.stringCount <= 6).map((t) => t.index);
  if (picked.length > 0) return picked;
  return song.tracks.filter((t) => !t.isPercussion).map((t) => t.index);
}

/**
 * Chord symbols for one bar, guessed from the notes (not the author's chart).
 * One symbol per bar, two only when both halves clearly name different chords.
 */
export function chordsForMeasure(
  song: TabSong,
  measureIndex: number,
  flats: boolean,
  previous: string | null,
  trackIndexes: readonly number[],
): { labels: ChordLabel[]; last: string | null } {
  const measure = song.measures[measureIndex];
  if (!measure) return { labels: [], last: previous };
  const labels: ChordLabel[] = [];
  const half = measure.lengthQuarters / 2;
  const first = pieceChord(song, trackIndexes, measureIndex, 0, half, flats);
  const second = pieceChord(song, trackIndexes, measureIndex, half, measure.lengthQuarters, flats);
  const whole = pieceChord(song, trackIndexes, measureIndex, 0, measure.lengthQuarters, flats);
  let last = previous;
  if (first && second && first.name !== second.name && first.score > 0.6 && second.score > 0.6) {
    if (first.name !== last) labels.push({ x: 0, name: first.name });
    labels.push({ x: 0.5, name: second.name });
    last = second.name;
  } else if (whole) {
    if (whole.name !== last) labels.push({ x: 0, name: whole.name });
    last = whole.name;
  }
  return { labels, last };
}

/** Chord symbols for every bar; each bar starts with the chord that is sounding (carried over). */
export function buildChordMap(song: TabSong, trackIndexes: readonly number[], flats: boolean): ChordLabel[][] {
  const map: ChordLabel[][] = [];
  let last: string | null = null;
  for (let i = 0; i < song.measures.length; i += 1) {
    const result = chordsForMeasure(song, i, flats, last, trackIndexes);
    let labels = result.labels;
    if (last && (labels.length === 0 || labels[0].x > 0)) labels = [{ x: 0, name: last }, ...labels];
    map.push(labels);
    last = result.last;
  }
  return map;
}

/* ------------------------------------------- project track <-> tab track */

export type TabTrackInfo = { name: string; perc: boolean; strings: number; lowest: number };
export type TabSourceRef = { fileId: string; track: number };

export function infoOfTrack(track: TabTrack): TabTrackInfo {
  return {
    name: track.name,
    perc: track.isPercussion,
    strings: track.stringCount,
    lowest: track.tuning.length > 0 ? Math.min(...track.tuning) : 0,
  };
}

type Category = "drums" | "bass" | "guitar" | "keys" | "other";

/** Category of a PROJECT track from its name (Russian, English, Spanish keywords). */
export function categoryOfName(name: string): Category {
  const n = name.toLowerCase();
  if (/бараб|ударн|бочк|перкус|драм|тарелк|хэт|хайхэт|томы|drum|kick|snare|hat|perc|batter|bombo|caja/.test(n)) return "drums";
  if (/бас|bass|bajo/.test(n)) return "bass";
  // Keys before guitar: "соло синтезатор" is a synth, not a guitar solo.
  if (/клав|piano|пиан|синт|synth|keys|key\b|орган|organ|pad|пэд|тесл|strings|скрип|струн/.test(n)) return "keys";
  if (/гитар|гит\b|guitar|gtr|riff|рифф|соло|solo|сольн|acoust|акуст|guitarra/.test(n)) return "guitar";
  return "other";
}

/** Category of a TAB track from what Guitar Pro knows about it. */
export function categoryOfTabTrack(info: TabTrackInfo): Category {
  if (info.perc) return "drums";
  if (info.strings >= 4 && info.strings <= 5 && info.lowest < 40) return "bass";
  if (info.strings >= 6 && info.strings <= 6) return "guitar";
  if (info.strings >= 7) return "keys";
  return "other";
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-zа-яё0-9]+/i).filter((word) => word.length > 2);
}

/**
 * Suggest which tab track belongs to each project track. Only a suggestion:
 * the player confirms or edits every row. A tab track may serve several
 * project tracks (all the drum tracks share the drum tab).
 */
export function autoMatchTracks(
  projectTracks: readonly { id: string; name: string }[],
  files: readonly { id: string; tracks: readonly TabTrackInfo[] }[],
): Record<string, TabSourceRef> {
  const candidates: { ref: TabSourceRef; info: TabTrackInfo; category: Category }[] = [];
  for (const file of files) {
    file.tracks.forEach((info, track) => {
      candidates.push({ ref: { fileId: file.id, track }, info, category: categoryOfTabTrack(info) });
    });
  }
  const used = new Set<string>();
  const result: Record<string, TabSourceRef> = {};
  for (const projectTrack of projectTracks) {
    const category = categoryOfName(projectTrack.name);
    if (category === "other") continue;
    const own = words(projectTrack.name);
    const pool = candidates.filter((candidate) => candidate.category === category);
    if (pool.length === 0) continue;
    const scored = pool.map((candidate) => {
      const key = `${candidate.ref.fileId}:${candidate.ref.track}`;
      const overlap = words(candidate.info.name).filter((word) => own.includes(word)).length;
      // All drum tracks of a project share the main drum tab; other parts prefer an unused tab track.
      const freshness = category === "drums" || !used.has(key) ? 1 : 0;
      return { candidate, key, score: overlap * 3 + freshness };
    });
    scored.sort((left, right) => right.score - left.score);
    const best = scored[0];
    used.add(best.key);
    result[projectTrack.id] = best.candidate.ref;
  }
  return result;
}

/* --------------------------------------------------------- drum notation */

export type PercussionNote = {
  x: number;
  /** Staff steps above the bottom line: 0 line, 1 space, 2 line... (negative below). */
  step: number;
  /** x = cymbal / hat, o = drum head. */
  head: "x" | "o";
  length: number;
};

/** General MIDI drum note -> position and notehead on the standard 5-line percussion staff. */
export function percussionPosition(midiNote: number): { step: number; head: "x" | "o" } | null {
  switch (midiNote) {
    case 35:
    case 36:
      return { step: 1, head: "o" }; // kick: bottom space
    case 38:
    case 40:
      return { step: 5, head: "o" }; // snare: third space
    case 37:
    case 39:
      return { step: 5, head: "x" }; // side stick / clap
    case 41:
    case 43:
      return { step: 3, head: "o" }; // floor / low tom
    case 45:
    case 47:
      return { step: 6, head: "o" }; // mid tom
    case 48:
    case 50:
      return { step: 7, head: "o" }; // high tom
    case 42:
    case 46:
      return { step: 9, head: "x" }; // hi-hat (closed / open)
    case 44:
      return { step: -1, head: "x" }; // pedal hi-hat
    case 51:
    case 53:
    case 59:
      return { step: 10, head: "x" }; // ride
    case 49:
    case 52:
    case 55:
    case 57:
      return { step: 11, head: "x" }; // crash
    default:
      return null;
  }
}

export function drawPercussionStaff(track: TabTrack, measureIndex: number, measure: TabMeasure): PercussionNote[] {
  const beats = track.measures[measureIndex];
  if (!beats) return [];
  const out: PercussionNote[] = [];
  for (const beat of beats) {
    if (beat.rest || beat.notes.length === 0) continue;
    const x = Math.min(1, Math.max(0, beat.start / measure.lengthQuarters));
    for (const note of beat.notes) {
      const place = percussionPosition(note.fret);
      if (place) out.push({ x, step: place.step, head: place.head, length: beat.length });
    }
  }
  return out;
}
