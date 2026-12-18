/**
 * "Musician" panel of the Live view: pure helpers. A device picks a role
 * (drums, bass, guitar, keys, vocals) and sees the tablature of its part for
 * the song that is playing. Everything here is read-only and independent of
 * the rest of the app, so it works the same for a network-session guest and
 * for the host.
 */
import type { SongRegionSummary } from "@libretracks/shared/models";
import type { ProjectSongTabs, ProjectTabFile } from "@libretracks/shared/tabs/projectTabs";
import { categoryOfName, categoryOfTabTrack } from "@libretracks/shared/tabs/tabLogic";

export type MusicianRole = "drums" | "bass" | "guitar" | "keys" | "vocals";

export const MUSICIAN_ROLES: readonly MusicianRole[] = ["drums", "bass", "guitar", "keys", "vocals"];

const ROLE_STORAGE_KEY = "lt.musician.role";
const OPEN_STORAGE_KEY = "lt.musician.open";

export function readStoredRole(): MusicianRole | "" {
  try {
    const raw = window.localStorage.getItem(ROLE_STORAGE_KEY);
    return (MUSICIAN_ROLES as readonly string[]).includes(raw ?? "") ? (raw as MusicianRole) : "";
  } catch {
    return "";
  }
}

export function writeStoredRole(role: MusicianRole | ""): void {
  try {
    window.localStorage.setItem(ROLE_STORAGE_KEY, role);
  } catch {
    // Blocked storage: the role is just not remembered.
  }
}

export function readStoredOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeStoredOpen(open: boolean): void {
  try {
    window.localStorage.setItem(OPEN_STORAGE_KEY, String(open));
  } catch {
    // Blocked storage: the panel just starts closed next time.
  }
}

/** Instrument family whose tablature a role reads; vocals have none. */
export function roleCategory(role: MusicianRole): "drums" | "bass" | "guitar" | "keys" | null {
  return role === "vocals" ? null : role;
}

export type RoleTab = { file: ProjectTabFile; trackIndex: number };

/**
 * The tablature a role should read for one song: the tab track linked to a
 * project track of that family (the link the band made in the set-list
 * editor) or, failing that, the first tab track of that family in any file.
 */
export function pickRoleTab(
  projectTracks: readonly { id: string; name: string }[],
  songTabs: ProjectSongTabs | undefined,
  role: MusicianRole,
): RoleTab | null {
  const category = roleCategory(role);
  if (!category || !songTabs || songTabs.files.length === 0) return null;
  for (const track of projectTracks) {
    if (categoryOfName(track.name) !== category) continue;
    const ref = songTabs.trackTabs[track.id];
    if (!ref) continue;
    const file = songTabs.files.find((candidate) => candidate.id === ref.fileId);
    if (file && ref.track >= 0 && ref.track < file.tracks.length) return { file, trackIndex: ref.track };
  }
  for (const file of songTabs.files) {
    const index = file.tracks.findIndex((info) => categoryOfTabTrack(info) === category);
    if (index >= 0) return { file, trackIndex: index };
  }
  return null;
}

/** The song playing at `seconds`; between songs, the next one; after all, the last. */
export function regionAtSeconds(
  regions: readonly SongRegionSummary[],
  seconds: number,
): SongRegionSummary | null {
  if (regions.length === 0) return null;
  const sorted = [...regions].sort((left, right) => left.startSeconds - right.startSeconds);
  const inside = sorted.find((region) => seconds >= region.startSeconds && seconds < region.endSeconds);
  if (inside) return inside;
  return sorted.find((region) => region.startSeconds > seconds) ?? sorted[sorted.length - 1];
}

/** Bars to draw: the current one and the next ones, clamped to the tab's length. */
export function visibleBars(measureIndex: number, total: number, count: number): number[] {
  if (total <= 0) return [];
  const first = Math.min(Math.max(measureIndex, 0), Math.max(0, total - count));
  return Array.from({ length: Math.min(count, total) }, (_, offset) => first + offset);
}
