import { describe, expect, it } from "vitest";

import type { SongRegionSummary } from "@libretracks/shared/models";
import type { ProjectSongTabs } from "@libretracks/shared/tabs/projectTabs";

import { pickRoleTab, regionAtSeconds, roleCategory, visibleBars } from "./musicianLogic";

const tracks = [
  { id: "t-drums", name: "Ударные" },
  { id: "t-bass", name: "Bass" },
  { id: "t-gtr", name: "Гитара ритм" },
  { id: "t-vox", name: "Вокал" },
];

const songTabs: ProjectSongTabs = {
  files: [
    {
      id: "f1",
      name: "song",
      tracks: [
        { name: "Guitar", perc: false, strings: 6, lowest: 40 },
        { name: "Bass", perc: false, strings: 4, lowest: 28 },
        { name: "Drums", perc: true, strings: 0, lowest: 0 },
      ],
      data: "",
    },
  ],
  trackTabs: { "t-bass": { fileId: "f1", track: 1 } },
};

describe("pickRoleTab", () => {
  it("uses the tab track linked to a project track of the role's family", () => {
    const picked = pickRoleTab(tracks, songTabs, "bass");
    expect(picked?.file.id).toBe("f1");
    expect(picked?.trackIndex).toBe(1);
  });

  it("falls back to the first tab track of that family when nothing is linked", () => {
    expect(pickRoleTab(tracks, songTabs, "guitar")?.trackIndex).toBe(0);
    expect(pickRoleTab(tracks, songTabs, "drums")?.trackIndex).toBe(2);
  });

  it("has nothing for vocals, for no tablature, or for a family without a tab track", () => {
    expect(roleCategory("vocals")).toBeNull();
    expect(pickRoleTab(tracks, songTabs, "vocals")).toBeNull();
    expect(pickRoleTab(tracks, undefined, "bass")).toBeNull();
    expect(pickRoleTab(tracks, { files: [], trackTabs: {} }, "bass")).toBeNull();
    expect(pickRoleTab(tracks, songTabs, "keys")).toBeNull();
  });
});

describe("regionAtSeconds", () => {
  const regions = [
    { id: "b", name: "B", startSeconds: 100, endSeconds: 200 },
    { id: "a", name: "A", startSeconds: 0, endSeconds: 90 },
  ] as SongRegionSummary[];

  it("finds the song playing, the next one in a gap, and the last one at the end", () => {
    expect(regionAtSeconds(regions, 10)?.id).toBe("a");
    expect(regionAtSeconds(regions, 95)?.id).toBe("b");
    expect(regionAtSeconds(regions, 150)?.id).toBe("b");
    expect(regionAtSeconds(regions, 500)?.id).toBe("b");
    expect(regionAtSeconds([], 5)).toBeNull();
  });
});

describe("visibleBars", () => {
  it("starts at the current bar and clamps to the tab", () => {
    expect(visibleBars(4, 20, 3)).toEqual([4, 5, 6]);
    expect(visibleBars(-1, 20, 3)).toEqual([0, 1, 2]);
    expect(visibleBars(19, 20, 3)).toEqual([17, 18, 19]);
    expect(visibleBars(25, 20, 3)).toEqual([17, 18, 19]);
    expect(visibleBars(0, 2, 3)).toEqual([0, 1]);
    expect(visibleBars(0, 0, 3)).toEqual([]);
  });
});
