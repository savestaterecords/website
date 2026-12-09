import { useEffect, useState } from 'react'

/** The serif title stack: Instrument Serif, then Kaisei HarunoUmi (Japanese), Tiro Devanagari Hindi, Amiri (Arabic). */
/** Arabic script: Amiri's marks reach far below the baseline, so its titles need more line height. */
export const isArabic = (text: string) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text)

export const TITLE_FONT = '400 1em "Instrument Serif", "Kaisei HarunoUmi", "Tiro Devanagari Hindi", "Amiri"'

/**
 * Whether the font slices `text` needs have loaded. Titles stay hidden until then, so Japanese,
 * Devanagari or Arabic never shows in a system font first and then swaps. Gives up waiting after `timeout` ms.
 */
export function useFontReady(text: string, font = TITLE_FONT, timeout = 1500): boolean {
  const [loaded, setLoaded] = useState<string | null>(null)
  const cached = document.fonts.check(font, text)
  useEffect(() => {
    if (cached) return
    let live = true
    const done = () => live && setLoaded(text)
    document.fonts.load(font, text).then(done, done)
    const t = setTimeout(done, timeout)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [cached, font, text, timeout])
  return cached || loaded === text
}
