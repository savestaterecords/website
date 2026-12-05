import type { CSSProperties } from "react";
import type { Player } from "../usePlayer";
import { formatTime } from "../lib/format";
import {
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  SpeakerIcon,
  SpeakerLoudIcon,
} from "./icons";
import Mark from "./Mark";
import { parseTitle } from "../lib/title";
import { Name } from "./Name";

interface Props {
  player: Player;
  artUrls: Map<string, string>;
  disabled?: boolean;
}

export default function Toolbar({ player, artUrls, disabled }: Props) {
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
    </header>
  );
}
