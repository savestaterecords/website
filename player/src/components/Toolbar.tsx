import type { CSSProperties } from "react";
import type { Player } from "../usePlayer";
import { formatTime } from "../lib/format";
import {
  LibraryIcon,
  NextIcon,
  NowPlayingIcon,
  SetlistIcon,
  VideoIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  RepeatIcon,
  SearchIcon,
  SpeakerIcon,
  SpeakerLoudIcon,
} from "./icons";
import Mark from "./Mark";
import { parseTitle } from "../lib/title";
import { Name } from "./Name";

export type Tab = "library" | "now-playing" | "video" | "setlists";

const TABS: { id: Tab; label: string; Icon: typeof LibraryIcon }[] = [
  { id: "library", label: "Library", Icon: LibraryIcon },
  { id: "now-playing", label: "Now Playing", Icon: NowPlayingIcon },
  { id: "video", label: "Video", Icon: VideoIcon },
  { id: "setlists", label: "Setlists", Icon: SetlistIcon },
];

interface Props {
  player: Player;
  artUrls: Map<string, string>;
  disabled?: boolean;
  tab: Tab;
  onTab: (tab: Tab) => void;
  query: string;
  onQuery: (query: string) => void;
  /** whether the Setlists tab shows */
  setlists: boolean;
}

export default function Toolbar({
  player,
  artUrls,
  disabled,
  tab,
  onTab,
  query,
  onQuery,
  setlists,
}: Props) {
  const {
    current,
    playing,
    loading,
    progress: downloaded,
    error,
    time,
    duration,
    volume,
  } = player;
  const art = current?.album.art
    ? artUrls.get(current.album.art.id)
    : undefined;
  const parsed = current ? parseTitle(current.track.title) : null;
  const progress = duration > 0 ? Math.min(1, time / duration) : 0;

  return (
    <header className="toolbar">
      <div className="toolbar-start">
        <Mark className="toolbar-mark" />
        <div className="transport">
          <button
            className="tb-btn"
            onClick={player.prev}
            disabled={disabled || !current}
            aria-label="Previous"
          >
            <PrevIcon />
          </button>
          <button
            className="tb-btn tb-btn-play"
            onClick={player.toggle}
            disabled={disabled}
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button
            className="tb-btn"
            onClick={player.next}
            disabled={disabled || !current}
            aria-label="Next"
          >
            <NextIcon />
          </button>
          <button
            className={`tb-btn tb-btn-repeat${player.repeat === "off" ? "" : " tb-btn-on"}`}
            onClick={player.cycleRepeat}
            aria-label={
              player.repeat === "off"
                ? "Repeat: off"
                : player.repeat === "album"
                  ? "Repeat: album"
                  : "Repeat: this track"
            }
            title={
              player.repeat === "off"
                ? "Repeat: off"
                : player.repeat === "album"
                  ? "Repeat: album"
                  : "Repeat: this track"
            }
          >
            <RepeatIcon />
            {player.repeat === "one" && <span className="tb-repeat-one">1</span>}
          </button>
          <div className="volume">
            <SpeakerIcon className="volume-icon" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => player.setVolume(Number(e.target.value))}
              style={{ "--fill": `${volume * 100}%` } as CSSProperties}
              aria-label="Volume"
            />
            <SpeakerLoudIcon className="volume-icon" />
          </div>
        </div>
      </div>

      <div className={`lcd${current ? "" : " lcd-idle"}`}>
        {current ? (
          <>
            <div className="lcd-art">
              {art ? (
                <img src={art} alt="" />
              ) : (
                <div className="art-placeholder" />
              )}
            </div>
            <div className="lcd-body">
              <div className={`lcd-title${parsed?.demo ? " demo" : ""}`}>
                {parsed?.title}
              </div>
              <div className="lcd-sub">
                {current.artist.name} – <Name raw={current.album.title} />
              </div>
              <div className="lcd-progress">
                <span className="lcd-time">
                  {loading
                    ? downloaded > 0
                      ? `${Math.floor(downloaded * 100)}%`
                      : ""
                    : formatTime(time)}
                </span>
                <input
                  type="range"
                  className={`scrubber${loading ? " scrubber-loading" : ""}`}
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={time}
                  disabled={loading || error}
                  onChange={(e) => player.seek(Number(e.target.value))}
                  style={{ "--fill": `${progress * 100}%` } as CSSProperties}
                  aria-label="Seek"
                />
                <span className="lcd-time">
                  {error
                    ? "error"
                    : loading
                      ? ""
                      : `-${formatTime(duration - time)}`}
                </span>
              </div>
            </div>
          </>
        ) : (
          <span className="lcd-name">Save State Records Demos</span>
        )}
      </div>

      <div className="toolbar-end">
      <label className="search">
        <SearchIcon className="search-icon" />
        <input
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              onQuery("");
              e.currentTarget.blur();
            }
          }}
          placeholder="Search"
          aria-label="Search the library"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <nav className="tabs" role="tablist" aria-label="View">
        {TABS.filter(({ id }) => setlists || id !== "setlists").map(({ id, label, Icon }) => (
          <button
            key={id}
            role="tab"
            className={`tab${tab === id ? " tab-on" : ""}`}
            aria-selected={tab === id}
            aria-label={label}
            title={label}
            onClick={() => onTab(id)}
          >
            <Icon />
          </button>
        ))}
      </nav>
      </div>
    </header>
  );
}
