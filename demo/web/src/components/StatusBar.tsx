import { libraryStatus, statusText } from '../lib/status'
import type { QueueItem } from '../lib/types'

interface Props {
  queue: QueueItem[]
  openKey: string | null
  currentIndex: number | null
}

/** iTunes-style bottom bar: library or album totals, or the current track within the open album. */
export default function StatusBar({ queue, openKey, currentIndex }: Props) {
  const text = statusText(queue, openKey, currentIndex)
  if (text) return <footer className="statusbar">{text}</footer>
  const lib = libraryStatus(queue)
  return (
    <footer className="statusbar">
      {lib.items}
      <span className="sb-wide"> – {lib.breakdown} – </span>
      <span className="sb-narrow">, </span>
      {lib.length}
    </footer>
  )
}
