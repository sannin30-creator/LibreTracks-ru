/**
 * Tablatures stored IN THE PROJECT (`tabs.json` next to the `.ltsession`).
 * The desktop edits them (import a .gp5, link its tracks to the project's
 * tracks); the Remote reads them from the host, so every phone gets them
 * without loading files by hand. Pure data helpers: no React, no DOM.
 */
import { unpackTab, type TabSourceRef, type TabTrackInfo, infoOfTrack, packTab } from "./tabLogic";
import type { TabSong } from "./gp5";

export const PROJECT_TABS_VERSION = 1;

export type ProjectTabFile = {
  id: string;
  /** Shown to the player (the .gp5 file name without extension). */
  name: string;
  /** Name, type and strings of every Guitar Pro track (to list them without unpacking). */
  tracks: TabTrackInfo[];
  /** The parsed song in the compact form of `packTab`. */
  data: string;
};

export type ProjectSongTabs = {
  files: ProjectTabFile[];
  /** Which tab track belongs to each PROJECT track (by project track id). */
  trackTabs: Record<string, TabSourceRef>;
};

export type ProjectTabs = {
  v: number;
  /** Per song (region id). */
  songs: Record<string, ProjectSongTabs>;
};

export function emptyProjectTabs(): ProjectTabs {
  return { v: PROJECT_TABS_VERSION, songs: {} };
}

export function emptySongTabs(): ProjectSongTabs {
  return { files: [], trackTabs: {} };
}

/** Tolerant: empty text, damaged JSON or a newer format give an empty set. */
export function parseProjectTabs(text: string | null | undefined): ProjectTabs {
  if (!text || !text.trim()) return emptyProjectTabs();
  try {
    const raw = JSON.parse(text) as Partial<ProjectTabs>;
    if (!raw || typeof raw !== "object" || raw.v !== PROJECT_TABS_VERSION || typeof raw.songs !== "object" || !raw.songs) {
      return emptyProjectTabs();
    }
    const songs: Record<string, ProjectSongTabs> = {};
    for (const [regionId, song] of Object.entries(raw.songs)) {
      if (!song || !Array.isArray(song.files)) continue;
      songs[regionId] = {
        files: song.files.filter(
          (file) => file && typeof file.id === "string" && typeof file.data === "string" && Array.isArray(file.tracks),
        ),
        trackTabs: song.trackTabs && typeof song.trackTabs === "object" ? song.trackTabs : {},
      };
    }
    return { v: PROJECT_TABS_VERSION, songs };
  } catch {
    return emptyProjectTabs();
  }
}

export function serializeProjectTabs(tabs: ProjectTabs): string {
  const songs: Record<string, ProjectSongTabs> = {};
  for (const [regionId, song] of Object.entries(tabs.songs)) {
    if (song.files.length > 0 || Object.keys(song.trackTabs).length > 0) songs[regionId] = song;
  }
  // Nothing left to store: an empty text removes the file from the project.
  if (Object.keys(songs).length === 0) return "";
  return JSON.stringify({ v: PROJECT_TABS_VERSION, songs });
}

function songOf(tabs: ProjectTabs, regionId: string): ProjectSongTabs {
  return tabs.songs[regionId] ?? emptySongTabs();
}

/** Adds a parsed .gp5 to a song. Returns the new set and the id of the file. */
export function addProjectTabFile(
  tabs: ProjectTabs,
  regionId: string,
  name: string,
  song: TabSong,
): { tabs: ProjectTabs; fileId: string } {
  const current = songOf(tabs, regionId);
  let fileId = "t" + Date.now().toString(36);
  while (current.files.some((file) => file.id === fileId)) fileId += "x";
  const file: ProjectTabFile = { id: fileId, name, tracks: song.tracks.map(infoOfTrack), data: packTab(song) };
  return {
    tabs: { ...tabs, songs: { ...tabs.songs, [regionId]: { ...current, files: [...current.files, file] } } },
    fileId,
  };
}

/** Removes a file and every link that pointed at it. */
export function removeProjectTabFile(tabs: ProjectTabs, regionId: string, fileId: string): ProjectTabs {
  const current = songOf(tabs, regionId);
  const trackTabs: Record<string, TabSourceRef> = {};
  for (const [projectTrackId, ref] of Object.entries(current.trackTabs)) {
    if (ref.fileId !== fileId) trackTabs[projectTrackId] = ref;
  }
  return {
    ...tabs,
    songs: { ...tabs.songs, [regionId]: { files: current.files.filter((file) => file.id !== fileId), trackTabs } },
  };
}

/** Links (or unlinks, with `null`) a project track to a track of a file. */
export function setProjectTrackTab(
  tabs: ProjectTabs,
  regionId: string,
  projectTrackId: string,
  ref: TabSourceRef | null,
): ProjectTabs {
  const current = songOf(tabs, regionId);
  const trackTabs = { ...current.trackTabs };
  if (ref) trackTabs[projectTrackId] = ref;
  else delete trackTabs[projectTrackId];
  return { ...tabs, songs: { ...tabs.songs, [regionId]: { ...current, trackTabs } } };
}

/** Replaces all links of a song (used by the automatic matching). */
export function replaceProjectTrackTabs(
  tabs: ProjectTabs,
  regionId: string,
  trackTabs: Record<string, TabSourceRef>,
): ProjectTabs {
  const current = songOf(tabs, regionId);
  return { ...tabs, songs: { ...tabs.songs, [regionId]: { ...current, trackTabs } } };
}

/** The song of a file, unpacked (null if the data is damaged). */
export function songOfProjectFile(file: ProjectTabFile): TabSong | null {
  return unpackTab(file.data);
}
