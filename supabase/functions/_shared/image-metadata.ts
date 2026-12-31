// Removes EXIF, GPS, XMP and other metadata without re-encoding the picture.
// Returns null when the bytes are not a well-formed JPEG, PNG or WebP file.
export type CleanImage = { bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' | 'image/webp'; extension: 'jpg' | 'png' | 'webp' }

function join(parts: Uint8Array[]) {
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) { output.set(part, offset); offset += part.length }
  return output
}
const ascii = (bytes: Uint8Array, start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length))

function cleanJpeg(bytes: Uint8Array): Uint8Array | null {
  const parts = [bytes.subarray(0, 2)]
  let position = 2
  while (position + 4 <= bytes.length) {
    if (bytes[position] !== 0xff) return null
    const marker = bytes[position + 1]
    if (marker === 0xff) { position += 1; continue }
    if (marker === 0xd9) { parts.push(bytes.subarray(position, position + 2)); return join(parts) }
    const length = (bytes[position + 2] << 8) | bytes[position + 3]
    if (length < 2 || position + 2 + length > bytes.length) return null
    // Keep JFIF (E0), colour profile (E2) and Adobe colour info (EE). Drop other APPn and comments.
    const isColourProfile = marker === 0xe2 && ascii(bytes, position + 4, 11) === 'ICC_PROFILE'
    const metadata = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xee && !isColourProfile)
    if (!metadata) parts.push(bytes.subarray(position, position + 2 + length))
    position += 2 + length
    if (marker === 0xda) {
      const start = position
      while (position + 1 < bytes.length && !(bytes[position] === 0xff && bytes[position + 1] !== 0 && !(bytes[position + 1] >= 0xd0 && bytes[position + 1] <= 0xd7))) position += 1
      if (position + 1 >= bytes.length) return null
      parts.push(bytes.subarray(start, position))
    }
  }
  // Anything after the end marker (such as a hidden second image) is never copied.
  if (bytes[position] === 0xff && bytes[position + 1] === 0xd9) { parts.push(bytes.subarray(position, position + 2)); return join(parts) }
  return null
}

const pngKeep = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs'])
function cleanPng(bytes: Uint8Array): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const parts = [bytes.subarray(0, 8)]
  let position = 8
  while (position + 12 <= bytes.length) {
    const length = view.getUint32(position)
    const end = position + 12 + length
    if (end > bytes.length) return null
    const type = ascii(bytes, position + 4, 4)
    if (pngKeep.has(type)) parts.push(bytes.subarray(position, end))
    if (type === 'IEND') return join(parts)
    position = end
  }
  return null
}

function cleanWebp(bytes: Uint8Array): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const limit = Math.min(bytes.length, view.getUint32(4, true) + 8)
  const parts: Uint8Array[] = []
  let position = 12
  while (position + 8 <= limit) {
    const type = ascii(bytes, position, 4)
    const length = view.getUint32(position + 4, true)
    const end = position + 8 + length + (length % 2)
    if (end > limit) return null
    if (['VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP'].includes(type)) parts.push(bytes.subarray(position, end))
    else if (type === 'VP8X') { const chunk = bytes.slice(position, end); chunk[8] &= ~0x0c; parts.push(chunk) }
    position = end
  }
  if (!parts.length) return null
  const header = bytes.slice(0, 12)
  new DataView(header.buffer).setUint32(4, 4 + parts.reduce((total, part) => total + part.length, 0), true)
  return join([header, ...parts])
}

export function stripImageMetadata(bytes: Uint8Array): CleanImage | null {
  if (bytes.length < 16) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8) { const clean = cleanJpeg(bytes); return clean && { bytes: clean, mime: 'image/jpeg', extension: 'jpg' } }
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG') { const clean = cleanPng(bytes); return clean && { bytes: clean, mime: 'image/png', extension: 'png' } }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') { const clean = cleanWebp(bytes); return clean && { bytes: clean, mime: 'image/webp', extension: 'webp' } }
  return null
}
