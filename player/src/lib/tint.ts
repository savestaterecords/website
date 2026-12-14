// iTunes 12-style panel colour: the artwork's dominant hue, toned down to
// sit in the dark palette (low lightness, reduced saturation).

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}

/** Weighted average favouring saturated, mid-light pixels; returns an hsl() string. */
export function panelTint(pixels: Uint8ClampedArray): string {
  let r = 0
  let g = 0
  let b = 0
  let w = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const [, s, l] = rgbToHsl(pixels[i], pixels[i + 1], pixels[i + 2])
    const weight = 0.05 + s * (1 - Math.abs(l - 0.5) * 2)
    r += pixels[i] * weight
    g += pixels[i + 1] * weight
    b += pixels[i + 2] * weight
    w += weight
  }
  if (w === 0) return 'hsl(0 0% 12%)'
  const [h, s] = rgbToHsl(r / w, g / w, b / w)
  return `hsl(${Math.round(h)} ${Math.round(Math.min(s, 0.6) * 55)}% 16%)`
}

export function tintFromImage(url: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const size = 24
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d')
      if (!ctx) return resolve('hsl(0 0% 12%)')
      ctx.drawImage(img, 0, 0, size, size)
      resolve(panelTint(ctx.getImageData(0, 0, size, size).data))
    }
    img.onerror = () => resolve('hsl(0 0% 12%)')
    img.src = url
  })
}
