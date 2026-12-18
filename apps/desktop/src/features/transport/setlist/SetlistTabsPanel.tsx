import { memo, useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { getSongTabs, setSongTabs } from "@libretracks/shared/desktopApi";
import type { TrackSummary } from "@libretracks/shared/models";
import { parseGp5 } from "@libretracks/shared/tabs/gp5";
import {
  addProjectTabFile,
  emptyProjectTabs,
  parseProjectTabs,
  removeProjectTabFile,
  replaceProjectTrackTabs,
  serializeProjectTabs,
  setProjectTrackTab,
  type ProjectTabs,
} from "@libretracks/shared/tabs/projectTabs";
import { autoMatchTracks } from "@libretracks/shared/tabs/tabLogic";

const MAX_FILE_BYTES = 8 * 1024 * 1024;

type SetlistTabsPanelProps = {
  regionId: string;
  tracks: readonly TrackSummary[];
};

/**
 * Edit → Tablature: the song's Guitar Pro files and which tab track belongs to
 * each track of the project. Everything is saved in the project folder
 * (`tabs.json`), so every connected Remote shows the tabs without loading
 * files by hand.
 */
function SetlistTabsPanelComponent({ regionId, tracks }: SetlistTabsPanelProps) {
  const { t } = useTranslation();
  const [tabs, setTabs] = useState<ProjectTabs | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSongTabs()
      .then((text) => {
        if (!cancelled) setTabs(parseProjectTabs(text));
      })
      .catch(() => {
        if (!cancelled) {
          setTabs(emptyProjectTabs());
          setMessage(t("projectTabs.loadFailed"));
        }
      });
    return () => {
      cancelled = true;
    };
    // Loaded once when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commit = useCallback(
    async (next: ProjectTabs) => {
      setTabs(next);
      try {
        await setSongTabs(serializeProjectTabs(next));
        setMessage(null);
      } catch (error) {
        setMessage(t("projectTabs.saveFailed", { error: String(error) }));
      }
    },
    [t],
  );

  const onFileChosen = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      input.value = "";
      if (!file || !tabs) return;
      setBusy(true);
      try {
        if (file.size > MAX_FILE_BYTES) throw new Error("too big");
        const parsed = parseGp5(await file.arrayBuffer());
        const added = addProjectTabFile(tabs, regionId, file.name.replace(/\.gp5$/i, ""), parsed);
        await commit(added.tabs);
      } catch {
        setMessage(t("projectTabs.badFile"));
      } finally {
        setBusy(false);
      }
    },
    [tabs, regionId, commit, t],
  );

  if (!tabs) {
    return <p className="lt-setlist-sections-hint">{t("common.loading")}</p>;
  }

  const song = tabs.songs[regionId];
  const files = song?.files ?? [];
  const trackTabs = song?.trackTabs ?? {};
  const projectTracks = tracks.filter((track) => track.kind !== "folder");
  const options = files.flatMap((file) =>
    file.tracks.map((info, index) => ({
      value: `${file.id}:${index}`,
      label: `${files.length > 1 ? `${file.name} · ` : ""}${info.name || `#${index + 1}`}`,
    })),
  );

  return (
    <div className="lt-tabs-panel">
      <p className="lt-setlist-sections-hint">{t("projectTabs.intro")}</p>

      <div className="lt-tabs-section">
        <div className="lt-tabs-head">
          <strong>{t("projectTabs.files")}</strong>
          <button
            type="button"
            className="lt-setlist-settings-button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            <span className="material-symbols-outlined" aria-hidden="true">upload_file</span>
            <span className="lt-setlist-sections-action-label">{t("projectTabs.addFile")}</span>
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".gp5"
            className="lt-tabs-file-input"
            onChange={onFileChosen}
          />
        </div>
        {files.length === 0 ? <p className="lt-setlist-sections-hint">{t("projectTabs.noFiles")}</p> : null}
        <ul className="lt-tabs-files">
          {files.map((file) => (
            <li key={file.id} className="lt-tabs-file">
              <span className="lt-tabs-file-name">{file.name}</span>
              <span className="lt-tabs-file-info">{t("projectTabs.tracksCount", { count: file.tracks.length })}</span>
              <button
                type="button"
                className="lt-setlist-settings-button"
                onClick={() => void commit(removeProjectTabFile(tabs, regionId, file.id))}
              >
                <span className="material-symbols-outlined" aria-hidden="true">delete</span>
                <span className="lt-setlist-sections-action-label">{t("projectTabs.removeFile")}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      {files.length > 0 ? (
        <div className="lt-tabs-section">
          <div className="lt-tabs-head">
            <strong>{t("projectTabs.bindingsTitle")}</strong>
            <button
              type="button"
              className="lt-setlist-settings-button"
              onClick={() =>
                void commit(
                  replaceProjectTrackTabs(
                    tabs,
                    regionId,
                    autoMatchTracks(
                      projectTracks,
                      files.map((file) => ({ id: file.id, tracks: file.tracks })),
                    ),
                  ),
                )
              }
            >
              <span className="material-symbols-outlined" aria-hidden="true">auto_fix_high</span>
              <span className="lt-setlist-sections-action-label">{t("projectTabs.autoMatch")}</span>
            </button>
            <button
              type="button"
              className="lt-setlist-settings-button"
              onClick={() => void commit(replaceProjectTrackTabs(tabs, regionId, {}))}
            >
              <span className="material-symbols-outlined" aria-hidden="true">link_off</span>
              <span className="lt-setlist-sections-action-label">{t("projectTabs.clearLinks")}</span>
            </button>
          </div>
          <p className="lt-setlist-sections-hint">{t("projectTabs.bindingsHelp")}</p>
          <ul className="lt-tabs-bindings">
            {projectTracks.map((track) => {
              const ref = trackTabs[track.id];
              const value = ref ? `${ref.fileId}:${ref.track}` : "";
              return (
                <li key={track.id} className="lt-tabs-binding">
                  <span className="lt-tabs-binding-name">{track.name}</span>
                  <select
                    className="lt-tabs-binding-select"
                    value={options.some((option) => option.value === value) ? value : ""}
                    onChange={(event) => {
                      const chosen = event.target.value;
                      if (!chosen) {
                        void commit(setProjectTrackTab(tabs, regionId, track.id, null));
                        return;
                      }
                      const cut = chosen.lastIndexOf(":");
                      void commit(
                        setProjectTrackTab(tabs, regionId, track.id, {
                          fileId: chosen.slice(0, cut),
                          track: Number(chosen.slice(cut + 1)),
                        }),
                      );
                    }}
                  >
                    <option value="">{t("projectTabs.noTab")}</option>
                    {options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <p className="lt-setlist-sections-hint">{t("projectTabs.remoteHint")}</p>
      {message ? <p className="lt-tabs-message">{message}</p> : null}
    </div>
  );
}

export const SetlistTabsPanel = memo(SetlistTabsPanelComponent);
