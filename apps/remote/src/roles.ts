/**
 * Role presets for the Remote: one tap fills the device with the screens a
 * musician needs. A role is just a ready-made layout built from the widgets
 * the Remote already has (plus the tablature widget), so everything stays
 * editable and the layout stays private to the device (localStorage).
 */
import { getRemoteStrings } from "./i18n";
import {
  DEFAULT_METRONOME_WIDGET_HEIGHT,
  DEFAULT_TAB_HEIGHT_REM,
  LAYOUT_COLUMNS,
  LAYOUT_VERSION,
  defaultLayout,
  newTabId,
  newWidgetId,
  type LayoutPresetProfile,
  type LayoutTab,
  type RemoteLayout,
  type WidgetPlacement,
  type WidgetType,
} from "./remoteLayout";

export type RoleId = "drums" | "bass" | "guitar" | "vocals" | "keys" | "sound";

export const ROLE_IDS: readonly RoleId[] = ["drums", "bass", "guitar", "vocals", "keys", "sound"];

const ROLE_STORAGE_KEY = "libretracks.remote.role";

export function roleLabel(id: RoleId): string {
  const strings = getRemoteStrings();
  switch (id) {
    case "drums":
      return strings.roleDrums;
    case "bass":
      return strings.roleBass;
    case "guitar":
      return strings.roleGuitar;
    case "vocals":
      return strings.roleVocals;
    case "keys":
      return strings.roleKeys;
    case "sound":
      return strings.roleSound;
  }
}

export function readStoredRole(): RoleId | "" {
  try {
    const raw = window.localStorage.getItem(ROLE_STORAGE_KEY);
    return (ROLE_IDS as readonly string[]).includes(raw ?? "") ? (raw as RoleId) : "";
  } catch {
    return "";
  }
}

export function writeStoredRole(id: RoleId): void {
  try {
    window.localStorage.setItem(ROLE_STORAGE_KEY, id);
  } catch {
    // Private mode: the role just is not remembered.
  }
}

function place(type: WidgetType, x: number, y: number, w: number, h: number): WidgetPlacement {
  return { id: newWidgetId(type), type, x, y, w, h };
}

function tab(name: string, widgets: WidgetPlacement[]): LayoutTab {
  return { id: newTabId(), name, widgets };
}

/** Three readouts on top, then the "what comes next" row. */
function headerRow(first: WidgetType, y: number): WidgetPlacement[] {
  return [place(first, 0, y, 8, 5), place("readoutBar", 8, y, 8, 5), place("nextMarker", 16, y, 8, 5)];
}

export function buildRoleLayout(id: RoleId, profile: LayoutPresetProfile): RemoteLayout {
  if (id === "sound") return defaultLayout(profile);
  const strings = getRemoteStrings();
  const full = LAYOUT_COLUMNS;
  const tabs: LayoutTab[] = [];

  switch (id) {
    case "drums":
      // Tempo, click, where we are and what comes next. Lyrics are not needed.
      tabs.push(
        tab(strings.defaultTabMain, [
          place("readoutBpm", 0, 0, 8, 5),
          place("readoutBar", 8, 0, 8, 5),
          place("readoutSignature", 16, 0, 8, 5),
          place("clickButton", 0, 5, 8, 5),
          place("countdownMarkerBars", 8, 5, 8, 5),
          place("nextMarker", 16, 5, 8, 5),
          place("markerGrid", 0, 10, full, 12),
          place("transportButtons", 0, 22, full, 4),
        ]),
        tab(strings.widgetTablature, [place("tablature", 0, 0, full, 20)]),
        tab(strings.metronomeSettings, [place("metronomeSettings", 0, 0, full, DEFAULT_METRONOME_WIDGET_HEIGHT)]),
      );
      break;
    case "bass":
      // Which part is playing and what is next. No click, no lyrics.
      tabs.push(
        tab(strings.defaultTabMain, [
          ...headerRow("currentKey", 0),
          place("markerGrid", 0, 5, full, 14),
          place("transportButtons", 0, 19, full, 4),
        ]),
        tab(strings.widgetTablature, [place("tablature", 0, 0, full, 20)]),
      );
      break;
    case "guitar":
      tabs.push(
        tab(strings.defaultTabMain, [
          ...headerRow("currentKey", 0),
          place("markerGrid", 0, 5, full, 14),
          place("transportButtons", 0, 19, full, 4),
        ]),
        tab(strings.widgetTablature, [place("tablature", 0, 0, full, 20)]),
        tab(strings.widgetLyrics, [place("lyrics", 0, 0, full, 22)]),
      );
      break;
    case "vocals":
      tabs.push(
        tab(strings.widgetLyrics, [
          ...headerRow("currentKey", 0),
          place("lyrics", 0, 5, full, 20),
          place("transportButtons", 0, 25, full, 4),
        ]),
        tab(strings.widgetMarkers, [place("markerGrid", 0, 0, full, 14)]),
      );
      break;
    case "keys":
      tabs.push(
        tab(strings.widgetLyrics, [
          ...headerRow("currentKey", 0),
          place("lyrics", 0, 5, full, 18),
          place("transportButtons", 0, 23, full, 4),
        ]),
        tab(strings.widgetMarkers, [place("markerGrid", 0, 0, full, 14)]),
      );
      break;
  }

  return {
    version: LAYOUT_VERSION,
    tabs,
    activeTabId: tabs[0].id,
    customized: true,
    presetProfile: profile,
    placementMode: "free",
    tabHeightRem: DEFAULT_TAB_HEIGHT_REM,
  };
}
