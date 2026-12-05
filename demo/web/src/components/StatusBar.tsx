import { statusText } from '../lib/status'
import type { QueueItem } from '../lib/types'

interface Props {
  queue: QueueItem[]
  openKey: string | null
  currentIndex: number | null
}

/** iTunes-style bottom bar: library or album totals, or the current track within the open album. */
export default function StatusBar({ queue, openKey, currentIndex }: Props) {
  return <footer className="statusbar">{statusText(queue, openKey, currentIndex)}</footer>
}
