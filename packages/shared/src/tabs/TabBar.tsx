/**
 * One bar of a tablature, drawn as SVG: guitar/bass tab, standard notation,
 * drum lanes or chord names. Pure presentation: shared by the Remote and by
 * the app (a network-session guest's "musician" panel). Styling is by class
 * (`tab-*`) so each app colours it with its own theme.
 */
import { memo } from "react";

import type { TabSong, TabTrack } from "./gp5";
import {
  DRUM_LANES,
  clefFor,
  drawMeasure,
  drawPercussionStaff,
  drawStaff,
  noteName,
  type ChordLabel,
} from "./tabLogic";

export type TabMode = "tab" | "notes" | "chords";

const ROW_GAP = 15;
const TOP_PAD = 16;
export const BAR_WIDTH = 240;
const LEFT_PAD = 6;
const STAFF_GAP = 8; // distance between staff lines
const STAFF_BOTTOM_STEPS = 8; // room (in half-spaces) below the staff
const STAFF_TOP_STEPS = 16; // room above the bottom line

function barX(x: number): number {
  return LEFT_PAD + 8 + x * (BAR_WIDTH - LEFT_PAD * 2 - 16);
}

export type BarProps = {
  track: TabTrack;
  measureIndex: number;
  mode: TabMode;
  flats: boolean;
  chords: ChordLabel[];
  /** 0..1 position of the playhead inside this bar, or null for none. */
  playhead: number | null;
  label: string;
  song: TabSong;
};

export const TabBar = memo(function TabBar({
  track,
  measureIndex,
  mode,
  flats,
  chords,
  playhead,
  label,
  song,
}: BarProps) {
  const measure = song.measures[measureIndex];
  if (!track || !measure) return <div className="tab-bar tab-bar-empty" />;

  const playheadLine = (top: number, bottom: number) =>
    playhead !== null ? <line className="tab-playhead" x1={barX(playhead)} x2={barX(playhead)} y1={top} y2={bottom} /> : null;

  if (mode === "chords") {
    const height = 52;
    return (
      <div className="tab-bar">
        <div className="tab-bar-number">{label}</div>
        <svg viewBox={`0 0 ${BAR_WIDTH} ${height}`} role="img" aria-label={label}>
          <line className="tab-barline" x1={0} x2={0} y1={6} y2={height - 6} />
          <line className="tab-barline" x1={BAR_WIDTH} x2={BAR_WIDTH} y1={6} y2={height - 6} />
          {chords.map((chord, index) => (
            <text key={index} className="tab-chord" x={barX(chord.x) - 4} y={34}>
              {chord.name}
            </text>
          ))}
          {playheadLine(2, height - 2)}
        </svg>
      </div>
    );
  }

  if (mode === "notes" && track.isPercussion) {
    const bottomY = STAFF_TOP_STEPS * (STAFF_GAP / 2) + 6;
    const height = bottomY + STAFF_BOTTOM_STEPS * (STAFF_GAP / 2) + 6;
    const hits = drawPercussionStaff(track, measureIndex, measure);
    const y = (step: number) => bottomY - step * (STAFF_GAP / 2);
    return (
      <div className="tab-bar">
        <div className="tab-bar-number">{label}</div>
        <svg viewBox={`0 0 ${BAR_WIDTH} ${height}`} role="img" aria-label={label}>
          {[0, 2, 4, 6, 8].map((step) => (
            <line key={step} className="tab-string" x1={0} x2={BAR_WIDTH} y1={y(step)} y2={y(step)} />
          ))}
          <line className="tab-barline" x1={0} x2={0} y1={y(8)} y2={y(0)} />
          <line className="tab-barline" x1={BAR_WIDTH} x2={BAR_WIDTH} y1={y(8)} y2={y(0)} />
          <line className="tab-barline" x1={7} x2={7} y1={y(6)} y2={y(2)} />
          <line className="tab-barline" x1={10} x2={10} y1={y(6)} y2={y(2)} />
          {hits.map((hit, index) => {
            const x = barX(hit.x) + 6;
            const ny = y(hit.step);
            const ledgerSteps: number[] = [];
            if (hit.step >= 10) for (let st = 10; st <= hit.step; st += 2) ledgerSteps.push(st);
            if (hit.step <= -2) for (let st = -2; st >= hit.step; st -= 2) ledgerSteps.push(st);
            return (
              <g key={index}>
                {ledgerSteps.map((st) => (
                  <line key={st} className="tab-string" x1={x - 7} x2={x + 7} y1={y(st)} y2={y(st)} />
                ))}
                {hit.head === "x" ? (
                  <g className="tab-drum-x">
                    <line x1={x - 3.8} x2={x + 3.8} y1={ny - 3.8} y2={ny + 3.8} />
                    <line x1={x - 3.8} x2={x + 3.8} y1={ny + 3.8} y2={ny - 3.8} />
                  </g>
                ) : (
                  <ellipse className="tab-head" cx={x} cy={ny} rx={4.6} ry={3.6} />
                )}
                {hit.length < 4 ? (
                  <line className="tab-stem" x1={x + 4.3} x2={x + 4.3} y1={ny} y2={ny - 22} />
                ) : null}
              </g>
            );
          })}
          {playheadLine(2, height - 2)}
        </svg>
      </div>
    );
  }

  if (mode === "notes" && !track.isPercussion) {
    const clef = clefFor(track);
    const bottomY = STAFF_TOP_STEPS * (STAFF_GAP / 2) + 6;
    const height = bottomY + STAFF_BOTTOM_STEPS * (STAFF_GAP / 2) + 6;
    const notes = drawStaff(track, measureIndex, measure, flats);
    const y = (step: number) => bottomY - step * (STAFF_GAP / 2);
    const ledgers = new Set<string>();
    return (
      <div className="tab-bar">
        <div className="tab-bar-number">{label}</div>
        <svg viewBox={`0 0 ${BAR_WIDTH} ${height}`} role="img" aria-label={label}>
          {[0, 2, 4, 6, 8].map((step) => (
            <line key={step} className="tab-string" x1={0} x2={BAR_WIDTH} y1={y(step)} y2={y(step)} />
          ))}
          <line className="tab-barline" x1={0} x2={0} y1={y(8)} y2={y(0)} />
          <line className="tab-barline" x1={BAR_WIDTH} x2={BAR_WIDTH} y1={y(8)} y2={y(0)} />
          <text className="tab-clef" x={3} y={y(4) + 4}>
            {clef === "treble" ? "G" : "F"}
          </text>
          {notes.map((note, index) => {
            const x = barX(note.x) + 6;
            const ny = y(note.step);
            const extra: number[] = [];
            if (note.step <= -2) for (let s = -2; s >= note.step; s -= 2) extra.push(s);
            if (note.step >= 10) for (let s = 10; s <= note.step; s += 2) extra.push(s);
            const hollow = note.length >= 2;
            const stemUp = note.step < 4;
            return (
              <g key={index}>
                {extra.map((s) => {
                  const key = `${Math.round(x)}:${s}`;
                  if (ledgers.has(key)) return null;
                  ledgers.add(key);
                  return <line key={key} className="tab-string" x1={x - 7} x2={x + 7} y1={y(s)} y2={y(s)} />;
                })}
                {note.accidental ? (
                  <text className="tab-accidental" x={x - 12} y={ny + 4}>
                    {note.accidental}
                  </text>
                ) : null}
                <ellipse className={hollow ? "tab-head is-hollow" : "tab-head"} cx={x} cy={ny} rx={4.6} ry={3.6} />
                {note.length < 4 ? (
                  <line
                    className="tab-stem"
                    x1={stemUp ? x + 4.3 : x - 4.3}
                    x2={stemUp ? x + 4.3 : x - 4.3}
                    y1={ny}
                    y2={stemUp ? ny - 22 : ny + 22}
                  />
                ) : null}
              </g>
            );
          })}
          {playheadLine(2, height - 2)}
        </svg>
      </div>
    );
  }

  // Tablature (and drum chart)
  const rows = track.isPercussion ? DRUM_LANES.length : Math.max(1, track.stringCount);
  const height = TOP_PAD + (rows - 1) * ROW_GAP + 12;
  const notes = drawMeasure(track, measureIndex, measure);
  return (
    <div className="tab-bar">
      <div className="tab-bar-number">{label}</div>
      <svg viewBox={`0 0 ${BAR_WIDTH} ${height}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={label}>
        {Array.from({ length: rows }, (_, row) => (
          <line
            key={row}
            className="tab-string"
            x1={0}
            x2={BAR_WIDTH}
            y1={TOP_PAD + row * ROW_GAP}
            y2={TOP_PAD + row * ROW_GAP}
          />
        ))}
        <line className="tab-barline" x1={0} x2={0} y1={TOP_PAD} y2={TOP_PAD + (rows - 1) * ROW_GAP} />
        <line
          className="tab-barline"
          x1={BAR_WIDTH}
          x2={BAR_WIDTH}
          y1={TOP_PAD}
          y2={TOP_PAD + (rows - 1) * ROW_GAP}
        />
        {track.isPercussion
          ? DRUM_LANES.map((lane, row) => (
              <text key={lane} className="tab-lane-name" x={2} y={TOP_PAD + row * ROW_GAP + 3}>
                {lane}
              </text>
            ))
          : null}
        {notes.map((note, index) => {
          const x = barX(note.x);
          const y = TOP_PAD + note.row * ROW_GAP;
          return track.isPercussion ? (
            <circle key={index} className="tab-drum-hit" cx={x} cy={y} r={4.5} />
          ) : (
            <g key={index}>
              <rect className="tab-note-bg" x={x - 6} y={y - 7} width={12} height={14} rx={2} />
              <text
                className={note.shifted ? "tab-note is-shifted" : note.tied ? "tab-note is-tied" : "tab-note"}
                x={x}
                y={y + 4}
                textAnchor="middle"
              >
                {note.label}
              </text>
            </g>
          );
        })}
        {playheadLine(2, height - 2)}
      </svg>
    </div>
  );
});
