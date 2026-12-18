import { memo, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";

import {
  getEffectiveBpmAt,
  type SongRegionSummary,
  type SongView,
  type TrackSummary,
} from "@libretracks/shared/models";

import { getRemoteStrings } from "./i18n";
import { lyricsRegionAt } from "./lyricsWidget";
import { parseGp5, type TabSong, type TabTrack } from "@libretracks/shared/tabs/gp5";
import { parseProjectTabs } from "@libretracks/shared/tabs/projectTabs";
import { TabBar, type TabMode } from "@libretracks/shared/tabs/TabBar";
import {
  DRUM_LANES,
  TUNING_PRESETS,
  buildChordMap,
  buildQuarterTable,
  clefFor,
  defaultChordTracks,
  defaultTrackIndex,
  drawMeasure,
  drawPercussionStaff,
  drawStaff,
  autoMatchTracks,
  infoOfTrack,
  noteName,
  packTab,
  positionInTab,
  quartersAt,
  retuneTrack,
  unpackTab,
  type ChordLabel,
  type TabSourceRef,
  type TabTrackInfo,
} from "@libretracks/shared/tabs/tabLogic";

const STRINGS = getRemoteStrings();
const POLL_MS = 100;
const OLD_STORAGE_PREFIX = "libretracks.remote.tab.";
const FILES_PREFIX = "libretracks.remote.tabfiles.";
const FILE_PREFIX = "libretracks.remote.tabfile.";
/** Ids of files that come from the project (tabs.json) start with this; phone-local ones never do. */
const PROJECT_FILE_PREFIX = "p:";
const SETTINGS_PREFIX = "libretracks.remote.tabsettings.";
const MAX_FILE_BYTES = 8 * 1024 * 1024;

type TabFileMeta = { id: string; name: string; tracks?: TabTrackInfo[] };
type TabSettings = {
  fileId: string;
  track: number;
  shift: number;
  bars: number;
  mode: TabMode;
  flats: boolean;
  /** Own tuning per "fileId:track" (highest string first). Missing = as in the file. */
  tunings: Record<string, number[]>;
  /** Which tab track belongs to each PROJECT track (by project track id). */
  trackTabs: Record<string, TabSourceRef>;
  /** The project track the player is playing now (its tab is shown). "" = pick the tab by hand. */
  mine: string;
};
const DEFAULT_SETTINGS: TabSettings = {
  fileId: "",
  track: -1,
  shift: 0,
  bars: 2,
  mode: "tab",
  flats: true,
  tunings: {},
  trackTabs: {},
  mine: "",
};

function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function storageRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // nothing to remove
  }
}

function readSettings(regionId: string): TabSettings {
  const raw = storageGet(SETTINGS_PREFIX + regionId);
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const parsed = JSON.parse(raw) as Partial<TabSettings>;
    return {
      fileId: typeof parsed.fileId === "string" ? parsed.fileId : "",
      track: typeof parsed.track === "number" ? parsed.track : -1,
      shift: typeof parsed.shift === "number" ? Math.round(parsed.shift) : 0,
      bars: parsed.bars === 1 || parsed.bars === 3 ? parsed.bars : 2,
      mode: parsed.mode === "notes" || parsed.mode === "chords" ? parsed.mode : "tab",
      flats: parsed.flats !== false,
      tunings: parsed.tunings && typeof parsed.tunings === "object" ? parsed.tunings : {},
      trackTabs: parsed.trackTabs && typeof parsed.trackTabs === "object" ? parsed.trackTabs : {},
      mine: typeof parsed.mine === "string" ? parsed.mine : "",
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function readFileList(regionId: string): TabFileMeta[] {
  const raw = storageGet(FILES_PREFIX + regionId);
  if (raw) {
    try {
      const list = JSON.parse(raw) as TabFileMeta[];
      if (Array.isArray(list)) {
        return list
          .filter((item) => item && typeof item.id === "string")
          .map((item) => {
            if (item.tracks) return item;
            const stored = storageGet(FILE_PREFIX + regionId + "." + item.id);
            const parsedSong = stored ? unpackTab(stored) : null;
            return parsedSong ? { ...item, tracks: parsedSong.tracks.map(infoOfTrack) } : item;
          });
      }
    } catch {
      // fall through to migration
    }
  }
  // Older versions kept a single file per song.
  const old = storageGet(OLD_STORAGE_PREFIX + regionId);
  if (old) {
    const meta: TabFileMeta = { id: "f0", name: "1", tracks: unpackTab(old)?.tracks.map(infoOfTrack) };
    if (storageSet(FILE_PREFIX + regionId + "." + meta.id, old)) {
      storageSet(FILES_PREFIX + regionId, JSON.stringify([meta]));
      storageRemove(OLD_STORAGE_PREFIX + regionId);
      return [meta];
    }
  }
  return [];
}

const BarView = TabBar;

function presetIdOf(tuning: readonly number[] | undefined): string {
  if (!tuning) return "file";
  const found = TUNING_PRESETS.find(
    (preset) => preset.tuning.length === tuning.length && preset.tuning.every((value, i) => value === tuning[i]),
  );
  return found ? found.id : "custom";
}

type Props = {
  songView: SongView | null;
  getPositionSeconds: () => number;
  /** Text of the project's tabs.json as sent by the host (null = not received yet). */
  projectTabsText: string | null;
  /** Asks the host for the project's tablatures (must be a stable function). */
  requestProjectTabs: () => void;
};

export function TabWidget({ songView, getPositionSeconds, projectTabsText, requestProjectTabs }: Props) {
  const [region, setRegion] = useState<SongRegionSummary | null>(null);
  const [files, setFiles] = useState<TabFileMeta[]>([]);
  const [song, setSong] = useState<TabSong | null>(null);
  const [settings, setSettings] = useState<TabSettings>(DEFAULT_SETTINGS);
  const [position, setPosition] = useState<{ measureIndex: number; fraction: number }>({
    measureIndex: 0,
    fraction: 0,
  });
  const [message, setMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const songViewRef = useRef(songView);
  songViewRef.current = songView;

  // Follow the song the playhead is in (else the next one, else the first).
  useEffect(() => {
    const update = () => {
      const current = songViewRef.current;
      if (!current || current.regions.length === 0) {
        setRegion(null);
        return;
      }
      const next = lyricsRegionAt(current.regions, getPositionSeconds());
      setRegion((previous) => (previous?.id === next?.id ? previous : next));
    };
    update();
    const timer = window.setInterval(update, 400);
    return () => window.clearInterval(timer);
  }, [getPositionSeconds]);

  const regionId = region?.id ?? null;

  // Tablatures that live in the PROJECT (added on the computer): the host sends tabs.json.
  const requestRef = useRef(requestProjectTabs);
  requestRef.current = requestProjectTabs;
  useEffect(() => {
    requestRef.current();
    const timer = window.setInterval(() => requestRef.current(), 15000);
    return () => window.clearInterval(timer);
  }, []);
  const projectTabs = useMemo(() => parseProjectTabs(projectTabsText), [projectTabsText]);
  const projectSong = regionId ? projectTabs.songs[regionId] : undefined;
  const projectFiles = useMemo<TabFileMeta[]>(
    () =>
      (projectSong?.files ?? []).map((file) => ({
        id: PROJECT_FILE_PREFIX + file.id,
        name: file.name,
        tracks: file.tracks,
      })),
    [projectSong],
  );
  const projectBindings = useMemo<Record<string, TabSourceRef>>(() => {
    const bindings: Record<string, TabSourceRef> = {};
    for (const [projectTrackId, ref] of Object.entries(projectSong?.trackTabs ?? {})) {
      bindings[projectTrackId] = { fileId: PROJECT_FILE_PREFIX + ref.fileId, track: ref.track };
    }
    return bindings;
  }, [projectSong]);
  const allFiles = useMemo(() => [...projectFiles, ...files], [projectFiles, files]);
  // Links made in the project, plus this phone's own (the phone's win).
  const allTrackTabs = useMemo(
    () => ({ ...projectBindings, ...settings.trackTabs }),
    [projectBindings, settings.trackTabs],
  );

  useEffect(() => {
    setMessage(null);
    if (!regionId) {
      setFiles([]);
      setSong(null);
      return;
    }
    setFiles(readFileList(regionId));
    setSettings(readSettings(regionId));
  }, [regionId]);

  // The tab of the project track the player picked ("mine") wins over the manual file/track choice.
  const mineSource = settings.mine ? allTrackTabs[settings.mine] : undefined;
  const mineActive = mineSource !== undefined && allFiles.some((item) => item.id === mineSource.fileId);
  const requestedFileId = allFiles.some((item) => item.id === settings.fileId)
    ? settings.fileId
    : (allFiles[0]?.id ?? "");
  const fileId = mineActive && mineSource ? mineSource.fileId : requestedFileId;
  const wantedTrack = mineActive && mineSource ? mineSource.track : settings.track;
  useEffect(() => {
    if (!regionId || !fileId) {
      setSong(null);
      return;
    }
    if (fileId.startsWith(PROJECT_FILE_PREFIX)) {
      const file = projectSong?.files.find((item) => PROJECT_FILE_PREFIX + item.id === fileId);
      setSong(file ? unpackTab(file.data) : null);
      return;
    }
    const raw = storageGet(FILE_PREFIX + regionId + "." + fileId);
    setSong(raw ? unpackTab(raw) : null);
  }, [regionId, fileId, projectSong]);

  const tempoSignature = songView
    ? songView.tempoMarkers.map((marker) => `${marker.startSeconds}:${marker.bpm}:${marker.ramp ? 1 : 0}`).join("|") +
      `#${songView.bpm}`
    : "";
  const regionStart = region?.startSeconds ?? 0;
  const regionEnd = region?.endSeconds ?? 0;
  const regionWarp = region ? `${region.transposeSemitones}:${region.warpEnabled ? 1 : 0}` : "";
  // The cumulative quarter-note table follows the project's tempo (and varispeed).
  const quarterTable = useMemo(() => {
    if (!songViewRef.current || !regionId) return null;
    const view = songViewRef.current;
    return buildQuarterTable((seconds) => getEffectiveBpmAt(view, seconds), regionStart, regionEnd);
    // tempoSignature/regionWarp stand in for the parts of songView that change timing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionId, regionStart, regionEnd, tempoSignature, regionWarp]);

  const trackIndex = useMemo(() => {
    if (!song) return 0;
    if (wantedTrack >= 0 && wantedTrack < song.tracks.length) return wantedTrack;
    return defaultTrackIndex(song);
  }, [song, wantedTrack]);

  const sourceKey = `${fileId}:${trackIndex}`;
  const customTuning = settings.tunings[sourceKey];
  const baseTrack = song ? song.tracks[trackIndex] : undefined;
  // The track as the player has it: re-fretted for the chosen strings.
  const track = useMemo(() => {
    if (!baseTrack) return undefined;
    return customTuning && !baseTrack.isPercussion ? retuneTrack(baseTrack, customTuning) : baseTrack;
  }, [baseTrack, customTuning]);

  const chordMap = useMemo(
    () => (song && settings.mode === "chords" ? buildChordMap(song, defaultChordTracks(song), settings.flats) : null),
    [song, settings.mode, settings.flats],
  );

  useEffect(() => {
    if (!song || !quarterTable || !songViewRef.current) return undefined;
    const bpmAtStart = getEffectiveBpmAt(songViewRef.current, regionStart);
    const tick = () => {
      const quarters = quartersAt(quarterTable, regionStart, getPositionSeconds(), bpmAtStart);
      const next = positionInTab(song.measures, quarters, settings.shift);
      setPosition((previous) =>
        previous.measureIndex === next.measureIndex && Math.abs(previous.fraction - next.fraction) < 0.02
          ? previous
          : next,
      );
    };
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    return () => window.clearInterval(timer);
  }, [song, quarterTable, regionStart, settings.shift, getPositionSeconds]);

  const changeSettings = useCallback(
    (patch: Partial<TabSettings>) => {
      setSettings((previous) => {
        const next = { ...previous, ...patch };
        if (regionId) storageSet(SETTINGS_PREFIX + regionId, JSON.stringify(next));
        return next;
      });
    },
    [regionId],
  );

  const setTuning = useCallback(
    (tuning: number[] | null) => {
      const tunings = { ...settings.tunings };
      if (tuning) tunings[sourceKey] = tuning;
      else delete tunings[sourceKey];
      changeSettings({ tunings });
    },
    [settings.tunings, sourceKey, changeSettings],
  );

  const onFileChosen = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      input.value = "";
      if (!file || !regionId) return;
      try {
        if (file.size > MAX_FILE_BYTES) throw new Error("too big");
        const parsed = parseGp5(await file.arrayBuffer());
        const id = "f" + Date.now().toString(36);
        const meta: TabFileMeta = {
          id,
          name: file.name.replace(/\.gp5$/i, ""),
          tracks: parsed.tracks.map(infoOfTrack),
        };
        const saved = storageSet(FILE_PREFIX + regionId + "." + id, packTab(parsed));
        const nextList = [...files, meta];
        if (saved) storageSet(FILES_PREFIX + regionId, JSON.stringify(nextList));
        setFiles(nextList);
        setMessage(saved ? null : STRINGS.tabsNotSaved);
        setSong(parsed);
        changeSettings({ fileId: id, track: -1, mine: "" });
      } catch {
        setMessage(STRINGS.tabsBadFile);
      }
    },
    [regionId, files, changeSettings],
  );

  const removeFile = useCallback(() => {
    // Files of the project can only be removed on the computer.
    if (!regionId || !fileId || fileId.startsWith(PROJECT_FILE_PREFIX)) return;
    storageRemove(FILE_PREFIX + regionId + "." + fileId);
    const nextList = files.filter((item) => item.id !== fileId);
    storageSet(FILES_PREFIX + regionId, JSON.stringify(nextList));
    setFiles(nextList);
    const trackTabs: Record<string, TabSourceRef> = {};
    for (const [projectTrackId, ref] of Object.entries(settings.trackTabs)) {
      if (ref.fileId !== fileId) trackTabs[projectTrackId] = ref;
    }
    changeSettings({ fileId: nextList[0]?.id ?? "", track: -1, mine: "", trackTabs });
  }, [regionId, fileId, files, settings.trackTabs, changeSettings]);

  const fileInput = (
    <input ref={fileInputRef} type="file" accept=".gp5" className="tab-file-input" onChange={onFileChosen} />
  );

  if (!region) {
    return <div className="tab-widget tab-widget-empty">{STRINGS.tabsNoSong}</div>;
  }

  if (!song || !track) {
    return (
      <div className="tab-widget tab-widget-empty">
        <p>{STRINGS.tabsEmpty}</p>
        <button type="button" className="tab-button" onClick={() => fileInputRef.current?.click()}>
          {STRINGS.tabsLoad}
        </button>
        {message ? <p className="tab-message">{message}</p> : null}
        {fileInput}
      </div>
    );
  }

  const lastIndex = song.measures.length - 1;
  const firstShown = Math.min(Math.max(position.measureIndex, 0), lastIndex);
  const shownIndexes: number[] = [];
  for (let i = 0; i < settings.bars && firstShown + i <= lastIndex; i += 1) shownIndexes.push(firstShown + i);
  const outside =
    position.measureIndex < 0 ? STRINGS.tabsBeforeStart : position.measureIndex > lastIndex ? STRINGS.tabsAfterEnd : null;

  const projectTracks: TrackSummary[] = (songView?.tracks ?? []).filter((item) => item.kind !== "folder");
  const boundProjectTracks = projectTracks.filter((item) => {
    const ref = allTrackTabs[item.id];
    return ref !== undefined && allFiles.some((file) => file.id === ref.fileId);
  });
  // For the track list: which project tracks use each tab track.
  const ownersOf = (fileKey: string, index: number): string =>
    projectTracks
      .filter((item) => {
        const ref = allTrackTabs[item.id];
        return ref !== undefined && ref.fileId === fileKey && ref.track === index;
      })
      .map((item) => item.name)
      .join(", ");
  const sourceOptions = allFiles.flatMap((file) =>
    (file.tracks ?? []).map((info, index) => ({
      value: `${file.id}:${index}`,
      label: `${allFiles.length > 1 ? file.name + " · " : ""}${info.name || `#${index + 1}`}`,
    })),
  );
  const currentFileFromProject = fileId.startsWith(PROJECT_FILE_PREFIX);
  const tuningPreset = presetIdOf(customTuning);
  const stringCount = customTuning ? customTuning.length : track.stringCount;
  const editableTuning = customTuning ?? baseTrack?.tuning ?? [];
  const pitchOptions: number[] = [];
  for (let pitch = 21; pitch <= 88; pitch += 1) pitchOptions.push(pitch);

  const modeButton = (mode: TabMode, text: string) => (
    <button
      type="button"
      className={settings.mode === mode ? "is-active" : ""}
      onClick={() => changeSettings({ mode })}
    >
      {text}
    </button>
  );

  return (
    <div className="tab-widget">
      <div className="tab-toolbar">
        {boundProjectTracks.length > 0 ? (
          <label className="tab-field">
            <span>{STRINGS.tabsMine}</span>
            <select
              value={mineActive ? settings.mine : ""}
              onChange={(event) => {
                const id = event.target.value;
                if (id) changeSettings({ mine: id });
                else changeSettings({ mine: "", fileId, track: trackIndex });
              }}
            >
              <option value="">{STRINGS.tabsMineManual}</option>
              {boundProjectTracks.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {allFiles.length > 1 ? (
          <label className="tab-field">
            <span>{STRINGS.tabsFile}</span>
            <select
              value={fileId}
              onChange={(event) => changeSettings({ fileId: event.target.value, track: -1, mine: "" })}
            >
              {allFiles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="tab-field">
          <span>{STRINGS.tabsTrack}</span>
          <select
            value={trackIndex}
            onChange={(event) => changeSettings({ fileId, track: Number(event.target.value), mine: "" })}
          >
            {song.tracks.map((item) => {
              const owners = ownersOf(fileId, item.index);
              const text = (item.name || `#${item.index + 1}`) + (owners ? ` ← ${owners}` : "");
              return (
                <option key={item.index} value={item.index}>
                  {text}
                </option>
              );
            })}
          </select>
        </label>
        <div className="tab-field">
          <span>{STRINGS.tabsMode}</span>
          <div className="tab-stepper">
            {modeButton("tab", baseTrack?.isPercussion ? STRINGS.tabsModePads : STRINGS.tabsModeTab)}
            {modeButton("notes", STRINGS.tabsModeNotes)}
            {modeButton("chords", STRINGS.tabsModeChords)}
          </div>
        </div>
        <div className="tab-field">
          <span>{STRINGS.tabsShift}</span>
          <div className="tab-stepper">
            <button type="button" onClick={() => changeSettings({ shift: settings.shift - 1 })} aria-label="−">
              −
            </button>
            <output>{settings.shift > 0 ? `+${settings.shift}` : settings.shift}</output>
            <button type="button" onClick={() => changeSettings({ shift: settings.shift + 1 })} aria-label="+">
              +
            </button>
          </div>
        </div>
        <div className="tab-field">
          <span>{STRINGS.tabsBarsShown}</span>
          <div className="tab-stepper">
            {[1, 2, 3].map((count) => (
              <button
                key={count}
                type="button"
                className={settings.bars === count ? "is-active" : ""}
                onClick={() => changeSettings({ bars: count })}
              >
                {count}
              </button>
            ))}
          </div>
        </div>
      </div>

      <details className="tab-more">
        <summary>{STRINGS.tabsAdvanced}</summary>
        {!baseTrack?.isPercussion ? (
          <div className="tab-toolbar">
            <label className="tab-field">
              <span>{STRINGS.tabsTuning}</span>
              <select
                value={tuningPreset}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "file") setTuning(null);
                  else if (value === "custom") setTuning([...editableTuning]);
                  else {
                    const preset = TUNING_PRESETS.find((item) => item.id === value);
                    if (preset) setTuning([...preset.tuning]);
                  }
                }}
              >
                <option value="file">{STRINGS.tabsTuningFile}</option>
                {TUNING_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
                <option value="custom">{STRINGS.tabsTuningCustom}</option>
              </select>
            </label>
            {tuningPreset === "custom" ? (
              <>
                <label className="tab-field">
                  <span>{STRINGS.tabsStrings}</span>
                  <select
                    value={stringCount}
                    onChange={(event) => {
                      const count = Number(event.target.value);
                      const next = [...editableTuning];
                      while (next.length < count) next.push(Math.max(21, (next[next.length - 1] ?? 45) - 5));
                      setTuning(next.slice(0, count));
                    }}
                  >
                    {[3, 4, 5, 6, 7, 8].map((count) => (
                      <option key={count} value={count}>
                        {count}
                      </option>
                    ))}
                  </select>
                </label>
                {editableTuning.map((pitch, index) => (
                  <label className="tab-field tab-field-narrow" key={index}>
                    <span>{index + 1}</span>
                    <select
                      value={pitch}
                      onChange={(event) => {
                        const next = [...editableTuning];
                        next[index] = Number(event.target.value);
                        setTuning(next);
                      }}
                    >
                      {pitchOptions.map((option) => (
                        <option key={option} value={option}>
                          {noteName(option, settings.flats, true)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </>
            ) : null}
            <div className="tab-field">
              <span>{STRINGS.tabsAccidentals}</span>
              <div className="tab-stepper">
                <button
                  type="button"
                  className={!settings.flats ? "is-active" : ""}
                  onClick={() => changeSettings({ flats: false })}
                >
                  ♯
                </button>
                <button
                  type="button"
                  className={settings.flats ? "is-active" : ""}
                  onClick={() => changeSettings({ flats: true })}
                >
                  ♭
                </button>
              </div>
            </div>
          </div>
        ) : null}
        <div className="tab-toolbar">
          <button type="button" className="tab-button tab-button-small" onClick={() => fileInputRef.current?.click()}>
            {STRINGS.tabsAddFile}
          </button>
          <button
            type="button"
            className="tab-button tab-button-small"
            onClick={removeFile}
            disabled={currentFileFromProject}
            title={currentFileFromProject ? STRINGS.tabsProjectFile : undefined}
          >
            {STRINGS.tabsRemoveFile}
          </button>
        </div>
        <div className="tab-bindings">
          <div className="tab-bindings-head">
            <strong>{STRINGS.tabsBindTitle}</strong>
            <button
              type="button"
              className="tab-button tab-button-small"
              onClick={() =>
                changeSettings({
                  // Tracks linked in the project keep their link: only the others are guessed.
                  trackTabs: autoMatchTracks(
                    projectTracks.filter((item) => projectBindings[item.id] === undefined),
                    allFiles.flatMap((file) => (file.tracks ? [{ id: file.id, tracks: file.tracks }] : [])),
                  ),
                })
              }
            >
              {STRINGS.tabsBindAuto}
            </button>
            <button
              type="button"
              className="tab-button tab-button-small"
              onClick={() => changeSettings({ trackTabs: {}, mine: "" })}
            >
              {STRINGS.tabsBindClear}
            </button>
          </div>
          <p className="tab-hint">{STRINGS.tabsBindHelp}</p>
          {projectTracks.length === 0 ? <p className="tab-hint">{STRINGS.tabsBindNoTracks}</p> : null}
          {projectTracks.map((item) => {
            const ref = allTrackTabs[item.id];
            const value = ref ? `${ref.fileId}:${ref.track}` : "";
            const fromProject = projectBindings[item.id] !== undefined;
            return (
              <label className="tab-binding-row" key={item.id}>
                <span className="tab-binding-name">{item.name}</span>
                <select
                  disabled={fromProject}
                  title={fromProject ? STRINGS.tabsProjectLink : undefined}
                  value={sourceOptions.some((option) => option.value === value) ? value : ""}
                  onChange={(event) => {
                    const chosen = event.target.value;
                    const trackTabs = { ...settings.trackTabs };
                    if (chosen) {
                      const cut = chosen.lastIndexOf(":");
                      trackTabs[item.id] = { fileId: chosen.slice(0, cut), track: Number(chosen.slice(cut + 1)) };
                    } else {
                      delete trackTabs[item.id];
                    }
                    changeSettings({ trackTabs });
                  }}
                >
                  <option value="">{STRINGS.tabsBindNone}</option>
                  {sourceOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
      </details>

      {outside ? <div className="tab-outside">{outside}</div> : null}
      <div className="tab-bars">
        {shownIndexes.map((measureIndex, order) => (
          <BarView
            key={measureIndex}
            song={song}
            track={track}
            measureIndex={measureIndex}
            mode={settings.mode}
            flats={settings.flats}
            chords={chordMap ? (chordMap[measureIndex] ?? []) : []}
            playhead={order === 0 && position.measureIndex === measureIndex ? position.fraction : null}
            label={STRINGS.tabsBar.replace("{n}", String(measureIndex + 1))}
          />
        ))}
      </div>
      {settings.mode === "chords" ? <p className="tab-hint">{STRINGS.tabsChordsGuess}</p> : null}
      {customTuning ? <p className="tab-hint">{STRINGS.tabsShiftedHint}</p> : null}
      <div className="tab-footer">
        <span className="tab-title">{song.title}</span>
        {fileInput}
      </div>
      {message ? <p className="tab-message">{message}</p> : null}
    </div>
  );
}
