import { statusText } from '../lib/status'
import type { QueueItem } from '../lib/types'

/** iTunes-style bottom bar: item count, total length, demo-title note for the selection. */
export default function StatusBar({ queue, selected }: { queue: QueueItem[]; selected: QueueItem[] | null }) {
  return <footer className="statusbar">{statusText(queue, selected)}</footer>
}
