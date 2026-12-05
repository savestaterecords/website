export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** iTunes status-bar length: "45 seconds", "52 minutes", "6.2 hours", "1 day". */
export function formatSpan(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  const tenth = (n: number) => Math.round(n * 10) / 10
  if (s < 59.5) return unit(Math.round(s), 'second')
  if (s < 3570) return unit(Math.round(s / 60), 'minute')
  if (s < 86400 - 180) return unit(tenth(s / 3600), 'hour')
  return unit(tenth(s / 86400), 'day')
}
