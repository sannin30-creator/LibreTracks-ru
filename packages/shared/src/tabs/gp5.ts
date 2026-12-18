/**
 * Minimal Guitar Pro 5 (.gp5) reader for the Remote's tablature widget.
 * Reads only what a player needs: tracks (name, strings, tuning, drums),
 * measures (time signature, tempo) and, per beat, its length and the
 * string/fret of every note. Everything else (effects, chords, mix changes)
 * is parsed only to skip it correctly. Supports file versions 5.00 and 5.10.
 * Free of React and DOM imports so it can be tested with plain Node.
 */

export type TabNote = {
  /** 1 = highest string (as Guitar Pro numbers them). */
  string: number;
  fret: number;
  /** Tied to the previous note of the same string (no new attack). */
  tied: boolean;
  dead: boolean;
  /** Set by re-tuning: the pitch did not fit the new strings and moved an octave. */
  shifted?: boolean;
};

export type TabBeat = {
  /** Start inside the measure, in quarter notes. */
  start: number;
  /** Length in quarter notes. */
  length: number;
  rest: boolean;
  notes: TabNote[];
};

export type TabMeasure = {
  number: number;
  /** Start in quarter notes from the beginning of the song. */
  startQuarters: number;
  numerator: number;
  denominator: number;
  /** Length in quarter notes. */
  lengthQuarters: number;
  /** Section name written in Guitar Pro (the "marker" of the measure), if any. */
  marker?: string;
};

export type TabTrack = {
  index: number;
  name: string;
  isPercussion: boolean;
  stringCount: number;
  /** MIDI pitch of each string, index 0 = string 1 (highest). */
  tuning: number[];
  capo: number;
  /** measures[i] holds the beats of measure i (voice 1 and 2 merged by start). */
  measures: TabBeat[][];
};

export type TabSong = {
  title: string;
  artist: string;
  version: string;
  tempo: number;
  measures: TabMeasure[];
  tracks: TabTrack[];
};

class Reader {
  private view: DataView;
  private bytes: Uint8Array;
  pos = 0;
  constructor(buffer: ArrayBuffer) {
    this.bytes = new Uint8Array(buffer);
    this.view = new DataView(buffer);
  }
  get length(): number {
    return this.bytes.length;
  }
  private need(count: number): void {
    if (this.pos + count > this.bytes.length) {
      throw new Error("Unexpected end of file at " + this.pos);
    }
  }
  skip(count: number): void {
    this.need(count);
    this.pos += count;
  }
  byte(): number {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }
  sbyte(): number {
    this.need(1);
    return this.view.getInt8(this.pos++);
  }
  bool(): boolean {
    return this.byte() !== 0;
  }
  short(): number {
    this.need(2);
    const value = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return value;
  }
  int(): number {
    this.need(4);
    const value = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return value;
  }
  double(): number {
    this.need(8);
    const value = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return value;
  }
  private text(count: number): string {
    this.need(count);
    const slice = this.bytes.subarray(this.pos, this.pos + count);
    this.pos += count;
    // Russian tabs are written in Windows-1251; Latin text is identical.
    return new TextDecoder("windows-1251").decode(slice);
  }
  /** Pascal string in a fixed-size field: [len][chars padded to size]. */
  byteSizeString(size: number): string {
    const length = this.byte();
    const count = size > 0 ? size : length;
    return this.text(count).slice(0, length);
  }
  /** [int total][byte len][chars], total = len + 1. */
  intByteSizeString(): string {
    const size = this.int() - 1;
    return this.byteSizeString(size);
  }
  /** [int len][chars]. */
  intSizeString(): string {
    return this.text(this.int());
  }
}

type Version = { major: number; minor: number; patch: number; text: string };

function parseVersion(text: string): Version {
  const match = /v(\d+)\.(\d+)/.exec(text);
  if (!match || match[1] !== "5") {
    throw new Error("Only Guitar Pro 5 files (.gp5) are supported");
  }
  const minor = Number(match[2]);
  // "5.00" -> 5.0.0, "5.10" -> 5.1.0
  return { major: 5, minor: Math.floor(minor / 10), patch: minor % 10, text };
}

function atLeast(version: Version, major: number, minor: number, patch: number): boolean {
  if (version.major !== major) return version.major > major;
  if (version.minor !== minor) return version.minor > minor;
  return version.patch >= patch;
}

function readBend(reader: Reader): void {
  reader.sbyte();
  reader.int();
  const points = reader.int();
  for (let i = 0; i < points; i += 1) {
    reader.int();
    reader.int();
    reader.byte();
  }
}

function readNoteEffects(reader: Reader): void {
  const flags1 = reader.byte();
  const flags2 = reader.byte();
  if (flags1 & 0x01) readBend(reader);
  if (flags1 & 0x10) {
    // Grace note: fret, dynamic, transition, duration, flags.
    reader.skip(5);
  }
  if (flags2 & 0x04) reader.byte(); // tremolo picking
  if (flags2 & 0x08) reader.byte(); // slide
  if (flags2 & 0x10) {
    const harmonic = reader.sbyte();
    if (harmonic === 2) reader.skip(3);
    else if (harmonic === 3) reader.skip(1);
  }
  if (flags2 & 0x20) reader.skip(2); // trill: fret, period
}

function readChord(reader: Reader): void {
  const newFormat = reader.bool();
  if (!newFormat) {
    throw new Error("Old-format chord diagrams are not supported");
  }
  reader.skip(16); // sharp, 3 blank, root, type, extension, bass, tonality
  reader.byteSizeString(22);
  reader.skip(2);
  reader.skip(3); // fifth, ninth, eleventh
  reader.int(); // first fret
  reader.skip(7 * 4); // string frets
  reader.skip(1 + 5 + 5 + 5); // barre count + frets + starts + ends
  reader.skip(7); // omissions
  reader.skip(1);
  reader.skip(7); // fingerings
  reader.skip(1); // show fingering
}

function readBeatEffects(reader: Reader): void {
  const flags1 = reader.byte();
  const flags2 = reader.byte();
  if (flags1 & 0x20) reader.sbyte(); // tap / slap / pop
  if (flags2 & 0x04) readBend(reader); // tremolo bar
  if (flags1 & 0x40) reader.skip(2); // stroke down / up
  if (flags2 & 0x02) reader.sbyte(); // pick stroke
}

function readMixTableChange(reader: Reader, version: Version): void {
  reader.sbyte(); // instrument
  reader.int();
  reader.int();
  reader.int();
  if (atLeast(version, 5, 1, 0)) reader.int();
  else {
    reader.short();
    reader.skip(1);
  }
  const volume = reader.sbyte();
  const balance = reader.sbyte();
  const chorus = reader.sbyte();
  const reverb = reader.sbyte();
  const phaser = reader.sbyte();
  const tremolo = reader.sbyte();
  reader.intByteSizeString(); // tempo name
  const tempo = reader.int();
  for (const value of [volume, balance, chorus, reverb, phaser, tremolo]) {
    if (value >= 0) reader.sbyte();
  }
  if (tempo >= 0) {
    reader.sbyte();
    if (atLeast(version, 5, 1, 0)) reader.bool();
  }
  reader.byte(); // all-tracks flags
  if (atLeast(version, 5, 1, 0)) {
    reader.sbyte(); // wah
    reader.intByteSizeString(); // rse effect
    reader.intByteSizeString(); // rse effect category
  }
}

type RawTrack = {
  name: string;
  isPercussion: boolean;
  stringCount: number;
  tuning: number[];
  capo: number;
};

const ENTERS_TIMES: Record<number, [number, number]> = {
  3: [3, 2],
  5: [5, 4],
  6: [6, 4],
  7: [7, 4],
  9: [9, 8],
  10: [10, 8],
  11: [11, 8],
  12: [12, 8],
  13: [13, 8],
};

function readBeat(
  reader: Reader,
  track: RawTrack,
  version: Version,
  start: number,
  lastFrets: number[],
): { beat: TabBeat; advance: number } {
  const flags = reader.byte();
  let status = 1;
  if (flags & 0x40) status = reader.byte();
  const exponent = reader.sbyte();
  let length = 4 / (1 << (exponent + 2));
  if (flags & 0x01) length *= 1.5;
  if (flags & 0x20) {
    const tuplet = reader.int();
    const pair = ENTERS_TIMES[tuplet];
    if (pair) length = (length * pair[1]) / pair[0];
  }
  if (flags & 0x02) readChord(reader);
  if (flags & 0x04) reader.intByteSizeString();
  if (flags & 0x08) readBeatEffects(reader);
  if (flags & 0x10) readMixTableChange(reader, version);
  const stringFlags = reader.byte();
  const notes: TabNote[] = [];
  for (let i = 0; i < 7; i += 1) {
    if (!(stringFlags & (1 << (6 - i)))) continue;
    const noteFlags = reader.byte();
    let type = 1;
    if (noteFlags & 0x20) type = reader.byte();
    if (noteFlags & 0x10) reader.sbyte(); // dynamic
    let fret = 0;
    if (noteFlags & 0x20) fret = reader.sbyte();
    if (noteFlags & 0x80) reader.skip(2); // fingering
    if (noteFlags & 0x01) reader.double(); // duration percent
    reader.byte(); // flags2 (swap accidentals)
    if (noteFlags & 0x08) readNoteEffects(reader);
    const stringNumber = i + 1;
    if (stringNumber > track.stringCount) continue;
    const tied = type === 2;
    if (tied) fret = lastFrets[stringNumber] ?? 0;
    else lastFrets[stringNumber] = fret;
    notes.push({ string: stringNumber, fret, tied, dead: type === 3 });
  }
  const flags2 = reader.short();
  if (flags2 & 0x0800) reader.byte();
  const empty = status === 0;
  const beat: TabBeat = { start, length, rest: status === 2 || notes.length === 0, notes };
  const advance = empty && notes.length === 0 ? 0 : length;
  return { beat, advance };
}

export function parseGp5(buffer: ArrayBuffer): TabSong {
  const reader = new Reader(buffer);
  const versionText = reader.byteSizeString(30);
  const version = parseVersion(versionText);

  const title = reader.intByteSizeString();
  reader.intByteSizeString(); // subtitle
  const artist = reader.intByteSizeString();
  for (let i = 0; i < 6; i += 1) reader.intByteSizeString(); // album, words, music, copyright, tabber, instructions
  const notices = reader.int();
  for (let i = 0; i < notices; i += 1) reader.intByteSizeString();

  // Lyrics
  reader.int();
  for (let i = 0; i < 5; i += 1) {
    reader.int();
    reader.intSizeString();
  }
  if (atLeast(version, 5, 1, 0)) {
    reader.int();
    reader.int();
    reader.skip(11);
  }
  // Page setup
  reader.skip(8 + 16 + 4 + 2);
  for (let i = 0; i < 9; i += 1) reader.intByteSizeString();
  // title, subtitle, artist, album, words, music, wordsAndMusic, copyright (2 lines), page number = 10 strings
  reader.intByteSizeString();

  reader.intByteSizeString(); // tempo name
  const tempo = reader.int();
  if (atLeast(version, 5, 1, 0)) reader.bool();
  reader.sbyte(); // key
  reader.int(); // octave
  reader.skip(64 * 12); // MIDI channels
  reader.skip(19 * 2); // directions
  reader.int(); // master reverb
  const measureCount = reader.int();
  const trackCount = reader.int();
  if (measureCount < 1 || measureCount > 5000 || trackCount < 1 || trackCount > 64) {
    throw new Error("Unreasonable measure or track count: file is damaged or not Guitar Pro 5");
  }

  const measures: TabMeasure[] = [];
  let numerator = 4;
  let denominator = 4;
  let startQuarters = 0;
  for (let i = 0; i < measureCount; i += 1) {
    if (i > 0) reader.skip(1);
    const flags = reader.byte();
    if (flags & 0x01) numerator = reader.sbyte();
    if (flags & 0x02) denominator = reader.sbyte();
    if (flags & 0x08) reader.sbyte(); // repeat close
    let marker: string | undefined;
    if (flags & 0x20) {
      marker = reader.intByteSizeString();
      reader.skip(4); // color
    }
    if (flags & 0x40) reader.skip(2); // key signature
    if (flags & 0x03) reader.skip(4); // beam groups
    if (!(flags & 0x10)) reader.skip(1);
    if (flags & 0x10) reader.byte(); // repeat alternative
    reader.byte(); // triplet feel
    const lengthQuarters = (numerator * 4) / denominator;
    measures.push({
      number: i + 1,
      startQuarters,
      numerator,
      denominator,
      lengthQuarters,
      marker,
    });
    startQuarters += lengthQuarters;
  }

  const rawTracks: RawTrack[] = [];
  for (let i = 0; i < trackCount; i += 1) {
    if (i === 0 || (version.minor === 0 && version.patch === 0)) reader.skip(1);
    const flags1 = reader.byte();
    const name = reader.byteSizeString(40);
    const stringCount = reader.int();
    const tuning: number[] = [];
    for (let s = 0; s < 7; s += 1) {
      const value = reader.int();
      if (s < stringCount) tuning.push(value);
    }
    reader.int(); // port
    reader.int(); // channel
    reader.int(); // effect channel
    reader.int(); // fret count
    const capo = reader.int();
    reader.skip(4); // color
    reader.short(); // settings flags
    reader.byte(); // auto accentuation
    reader.byte(); // bank
    // Track RSE
    reader.byte(); // humanize
    reader.skip(12);
    reader.skip(12);
    reader.int(); // instrument
    reader.int();
    reader.int(); // sound bank
    if (atLeast(version, 5, 1, 0)) reader.int();
    else {
      reader.short();
      reader.skip(1);
    }
    if (atLeast(version, 5, 1, 0)) {
      reader.skip(4); // equalizer
      reader.intByteSizeString();
      reader.intByteSizeString();
    }
    rawTracks.push({ name, isPercussion: (flags1 & 0x01) !== 0, stringCount, tuning, capo });
  }
  reader.skip(version.minor === 0 && version.patch === 0 ? 2 : 1);

  const tracks: TabTrack[] = rawTracks.map((raw, index) => ({
    index,
    name: raw.name,
    isPercussion: raw.isPercussion,
    stringCount: raw.stringCount,
    tuning: raw.tuning,
    capo: raw.capo,
    measures: [],
  }));
  const lastFretsPerTrack: number[][] = rawTracks.map(() => []);

  for (let m = 0; m < measureCount; m += 1) {
    for (let t = 0; t < trackCount; t += 1) {
      const beats: TabBeat[] = [];
      try {
      for (let voice = 0; voice < 2; voice += 1) {
        const beatCount = reader.int();
        if (beatCount < 0 || beatCount > 512) {
          throw new Error("Damaged beat count in measure " + (m + 1));
        }
        let start = 0;
        for (let b = 0; b < beatCount; b += 1) {
          const { beat, advance } = readBeat(reader, rawTracks[t], version, start, lastFretsPerTrack[t]);
          if (voice === 0 || beat.notes.length > 0) beats.push(beat);
          start += advance;
        }
      }
      if (reader.pos < reader.length) reader.byte(); // line break (absent after the very last measure)
      } catch (error) {
        throw new Error("measure " + (m + 1) + " track " + (t + 1) + ": " + (error as Error).message);
      }
      beats.sort((left, right) => left.start - right.start);
      tracks[t].measures.push(beats);
    }
  }

  return { title, artist, version: versionText, tempo, measures, tracks };
}
