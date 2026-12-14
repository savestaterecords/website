// Inline SVG glyphs, drawn on a 16-unit grid, filled with currentColor.

type P = { className?: string }

export const PlayIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4 2.5v11l9.5-5.5z" fill="currentColor" />
  </svg>
)

export const PauseIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" fill="currentColor" />
  </svg>
)

export const PrevIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 8l7-5v10zM1 8l7-5v10z" fill="currentColor" />
  </svg>
)

export const NextIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 8L1 3v10zM15 8L8 3v10z" fill="currentColor" />
  </svg>
)

export const SpeakerIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 6h3l4-3.5v11L5 10H2z" fill="currentColor" />
    <path d="M11 5.5a3.5 3.5 0 010 5" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinecap="round" />
  </svg>
)

export const SpeakerLoudIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M1 6h2.5l3.5-3.5v11L3.5 10H1z" fill="currentColor" />
    <path
      d="M9.5 5.5a3.5 3.5 0 010 5M11.5 3.5a6.3 6.3 0 010 9"
      stroke="currentColor"
      strokeWidth="1.3"
      fill="none"
      strokeLinecap="round"
    />
  </svg>
)

export const LinkIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 014 4l-1 1M9 11.5l-1 1a2.8 2.8 0 01-4-4l1-1"
      stroke="currentColor"
      strokeWidth="1.4"
      fill="none"
      strokeLinecap="round"
    />
  </svg>
)

export const CheckIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const DownloadIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M8 2v8M4.5 7L8 10.5 11.5 7M3 13.5h10"
      stroke="currentColor"
      strokeWidth="1.4"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

// Tabs

export const LibraryIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" fill="currentColor" />
  </svg>
)

export const NowPlayingIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M6 2.5L14 1v9.6a2.2 2.2 0 1 1-1.5-2.1V4.6L7.5 5.5v6.6A2.2 2.2 0 1 1 6 10z" fill="currentColor" />
  </svg>
)

export const SetlistIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M1.5 3h2v2h-2zM5.5 3.25h9v1.5h-9zM1.5 7h2v2h-2zM5.5 7.25h9v1.5h-9zM1.5 11h2v2h-2zM5.5 11.25h9v1.5h-9z"
      fill="currentColor"
    />
  </svg>
)

export const RepeatIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M4 4.5h7.5V3l2.5 2.25-2.5 2.25V6H4a1 1 0 0 0-1 1v1.5H1.5V7A2.5 2.5 0 0 1 4 4.5zM12 11.5H4.5V13L2 10.75 4.5 8.5V10H12a1 1 0 0 0 1-1V7.5h1.5V9a2.5 2.5 0 0 1-2.5 2.5z"
      fill="currentColor"
    />
  </svg>
)

export const SearchIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M7 2a5 5 0 0 1 3.96 8.05l3.5 3.5-1.06 1.06-3.5-3.5A5 5 0 1 1 7 2zm0 1.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"
      fill="currentColor"
    />
  </svg>
)

export const VideoIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M1.5 3.5h13v9h-13zM6.5 5.75v4.5L10.5 8z" fill="currentColor" fillRule="evenodd" />
  </svg>
)

/** The no-video graphic: a screen with a play mark cut out, every corner softened. */
export const VideoPlaceholderIcon = ({ className }: P) => (
  <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
    <defs>
      <mask id="video-placeholder-cut">
        <rect x="0" y="0" width="16" height="16" fill="#fff" />
        <path d="M6.9 6.1v3.8L9.9 8z" fill="#000" stroke="#000" strokeWidth="1.1" strokeLinejoin="round" />
      </mask>
    </defs>
    <rect x="1.5" y="3.5" width="13" height="9" rx="2.2" fill="currentColor" mask="url(#video-placeholder-cut)" />
  </svg>
)
