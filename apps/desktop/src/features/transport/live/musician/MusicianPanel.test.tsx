import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SongView } from "@libretracks/shared/models";
import type { TabSong } from "@libretracks/shared/tabs/gp5";
import { packTab } from "@libretracks/shared/tabs/tabLogic";

const api = vi.hoisted(() => ({ getSongTabs: vi.fn<() => Promise<string>>() }));
vi.mock("@libretracks/shared/desktopApi", () => ({ getSongTabs: api.getSongTabs }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { MusicianPanel } from "./MusicianPanel";

// 8 bars of 4/4; the guitar plays an open string on the first beat of every bar.
function fixtureTab(): TabSong {
  const measures = Array.from({ length: 8 }, (_, index) => ({
    number: index + 1,
    startQuarters: index * 4,
    numerator: 4,
    denominator: 4,
    lengthQuarters: 4,
  }));
  return {
    title: "Riff",
    artist: "",
    version: "5",
    tempo: 120,
    measures,
    tracks: [
      {
        index: 0,
        name: "Guitar",
        isPercussion: false,
        stringCount: 6,
        tuning: [64, 59, 55, 50, 45, 40],
        capo: 0,
        measures: measures.map(() => [
          { start: 0, length: 1, rest: false, notes: [{ string: 2, fret: 3, tied: false, dead: false }] },
        ]),
      },
    ],
  };
}

const tabsText = JSON.stringify({
  v: 1,
  songs: {
    r1: {
      files: [
        {
          id: "f1",
          name: "Riff",
          tracks: [{ name: "Guitar", perc: false, strings: 6, lowest: 40 }],
          data: packTab(fixtureTab()),
        },
      ],
      trackTabs: { "t-gtr": { fileId: "f1", track: 0 } },
    },
  },
});

const song = {
  bpm: 120,
  tempoMarkers: [],
  regions: [{ id: "r1", name: "Song One", startSeconds: 0, endSeconds: 16, transposeSemitones: 0, warpEnabled: false }],
  tracks: [{ id: "t-gtr", name: "Guitar", kind: "audio" }],
} as unknown as SongView;

describe("MusicianPanel", () => {
  beforeEach(() => {
    window.localStorage.clear();
    api.getSongTabs.mockReset();
    api.getSongTabs.mockResolvedValue(tabsText);
  });

  it("asks for a role first, then shows the bars of that part with the playhead", async () => {
    const positionSecondsRef = { current: 1 }; // one second at 120 BPM = 2 quarters: half of bar 1
    const { container } = render(<MusicianPanel song={song} positionSecondsRef={positionSecondsRef} onClose={() => {}} />);
    expect(screen.getByText("musician.pickRole")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "musician.roles.guitar" }));
    await waitFor(() => expect(container.querySelectorAll(".tab-bar").length).toBe(3));
    expect(container.querySelectorAll(".tab-playhead").length).toBe(1);
    expect(window.localStorage.getItem("lt.musician.role")).toBe("guitar");
    expect(screen.getByText(/Song One/)).toBeTruthy();
  });

  it("follows the playhead to later bars", async () => {
    window.localStorage.setItem("lt.musician.role", "guitar");
    const positionSecondsRef = { current: 0.5 };
    const { container } = render(<MusicianPanel song={song} positionSecondsRef={positionSecondsRef} onClose={() => {}} />);
    await waitFor(() => expect(container.querySelectorAll(".tab-bar").length).toBe(3));
    const firstLabel = () => container.querySelector(".tab-bar-number")?.textContent;
    expect(firstLabel()).toBe("1");
    positionSecondsRef.current = 6; // 12 quarters: bar 4
    await waitFor(() => expect(firstLabel()).toBe("4"), { timeout: 1500 });
  });

  it("explains when a song has no tablature, when a part is missing, and for vocals", async () => {
    api.getSongTabs.mockResolvedValue("");
    window.localStorage.setItem("lt.musician.role", "guitar");
    render(<MusicianPanel song={song} positionSecondsRef={{ current: 0 }} onClose={() => {}} />);
    expect(await screen.findByText("musician.noTabs")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "musician.roles.vocals" }));
    expect(screen.getByText("musician.vocalsHint")).toBeTruthy();
  });

  it("reports a host that cannot be read, and closes", async () => {
    api.getSongTabs.mockRejectedValue(new Error("offline"));
    window.localStorage.setItem("lt.musician.role", "bass");
    const onClose = vi.fn();
    render(<MusicianPanel song={song} positionSecondsRef={{ current: 0 }} onClose={onClose} />);
    expect(await screen.findByText("musician.loadError")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "musician.close" }));
    });
    expect(onClose).toHaveBeenCalled();
  });
});
