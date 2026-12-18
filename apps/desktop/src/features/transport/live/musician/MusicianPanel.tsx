import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { getSongTabs } from "@libretracks/shared/desktopApi";
import { getEffectiveBpmAt, type SongView } from "@libretracks/shared/models";
import { parseProjectTabs, type ProjectTabs } from "@libretracks/shared/tabs/projectTabs";
import { TabBar } from "@libretracks/shared/tabs/TabBar";
import { buildQuarterTable, positionInTab, quartersAt, unpackTab } from "@libretracks/shared/tabs/tabLogic";

import {
  MUSICIAN_ROLES,
  pickRoleTab,
  readStoredRole,
  regionAtSeconds,
  roleCategory,
  visibleBars,
  writeStoredRole,
  type MusicianRole,
} from "./musicianLogic";
import "./MusicianPanel.css";

const POLL_MS = 100;
const BARS_SHOWN = 3;

type Props = {
  song: SongView;
  positionSecondsRef: { current: number };
  onClose: () => void;
};

function MusicianPanelComponent({ song, positionSecondsRef, onClose }: Props) {
  const { t } = useTranslation();
  const [role, setRole] = useState<MusicianRole | "">(() => readStoredRole());
  const [tabs, setTabs] = useState<ProjectTabs | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [seconds, setSeconds] = useState(() => positionSecondsRef.current);

  const loadTabs = useCallback(() => {
    setLoadFailed(false);
    getSongTabs()
      .then((text) => setTabs(parseProjectTabs(text)))
      .catch(() => setLoadFailed(true));
  }, []);
  useEffect(() => {
    loadTabs();
  }, [loadTabs]);

  // Follow the playhead (a ref: it moves too often for React state).
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(positionSecondsRef.current), POLL_MS);
    return () => window.clearInterval(timer);
  }, [positionSecondsRef]);

  const chooseRole = useCallback((next: MusicianRole) => {
    setRole(next);
    writeStoredRole(next);
  }, []);

  const region = useMemo(() => regionAtSeconds(song.regions, seconds), [song.regions, seconds]);
  const songTabs = region ? tabs?.songs[region.id] : undefined;
  const roleTab = useMemo(
    () => (role ? pickRoleTab(song.tracks, songTabs, role) : null),
    [role, song.tracks, songTabs],
  );
  const tabSong = useMemo(() => (roleTab ? unpackTab(roleTab.file.data) : null), [roleTab]);
  const track = tabSong && roleTab ? tabSong.tracks[roleTab.trackIndex] : undefined;

  const regionStart = region?.startSeconds ?? 0;
  const regionEnd = region?.endSeconds ?? 0;
  const tempoSignature =
    song.tempoMarkers.map((marker) => `${marker.startSeconds}:${marker.bpm}:${marker.ramp ? 1 : 0}`).join("|") +
    `#${song.bpm}`;
  const quarterTable = useMemo(() => {
    if (!region) return null;
    return buildQuarterTable((at) => getEffectiveBpmAt(song, at), regionStart, regionEnd);
    // tempoSignature stands in for the parts of `song` that change timing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region?.id, regionStart, regionEnd, tempoSignature]);

  const position = useMemo(() => {
    if (!tabSong || !quarterTable) return null;
    const quarters = quartersAt(quarterTable, regionStart, seconds, getEffectiveBpmAt(song, regionStart));
    return positionInTab(tabSong.measures, quarters, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabSong, quarterTable, regionStart, seconds]);

  const bars = tabSong && position ? visibleBars(position.measureIndex, tabSong.measures.length, BARS_SHOWN) : [];

  let message: string | null = null;
  if (!role) message = t("musician.pickRole");
  else if (role && roleCategory(role) === null) message = t("musician.vocalsHint");
  else if (loadFailed) message = t("musician.loadError");
  else if (tabs === null) message = t("musician.loading");
  else if (!region) message = t("musician.noRegion");
  else if (!songTabs || songTabs.files.length === 0) message = t("musician.noTabs");
  else if (!roleTab || !tabSong || !track) message = t("musician.noRoleTab", { role: t(`musician.roles.${role}`) });

  return (
    <section className="lt-musician" aria-label={t("musician.title")}>
      <header className="lt-musician-header">
        <strong className="lt-musician-title">{t("musician.title")}</strong>
        <div className="lt-musician-roles" role="group" aria-label={t("musician.role")}>
          {MUSICIAN_ROLES.map((id) => (
            <button
              key={id}
              type="button"
              className={`lt-musician-role${role === id ? " is-active" : ""}`}
              aria-pressed={role === id}
              onClick={() => chooseRole(id)}
            >
              {t(`musician.roles.${id}`)}
            </button>
          ))}
        </div>
        <button type="button" className="lt-musician-icon" onClick={loadTabs} title={t("musician.refresh")} aria-label={t("musician.refresh")}>
          <span className="material-symbols-outlined" aria-hidden="true">refresh</span>
        </button>
        <button type="button" className="lt-musician-icon" onClick={onClose} title={t("musician.close")} aria-label={t("musician.close")}>
          <span className="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </header>
      {region ? <p className="lt-musician-song">{region.name}{roleTab ? ` · ${roleTab.file.name}` : ""}</p> : null}
      {message ? (
        <p className="lt-musician-message">{message}</p>
      ) : (
        <div className="lt-musician-bars">
          {bars.map((index) => (
            <TabBar
              key={index}
              track={track!}
              measureIndex={index}
              mode="tab"
              flats={false}
              chords={[]}
              playhead={position && position.measureIndex === index ? position.fraction : null}
              label={String(index + 1)}
              song={tabSong!}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export const MusicianPanel = memo(MusicianPanelComponent);
