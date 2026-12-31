import { describe, expect, it } from 'vitest'
import { stripImageMetadata } from '../supabase/functions/_shared/image-metadata'

const text = (value: string) => [...value].map(character => character.charCodeAt(0))
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body]
const has = (bytes: Uint8Array, value: string) => String.fromCharCode(...bytes).includes(value)

describe('photo metadata removal', () => {
  it('removes GPS EXIF, comments and trailing data from a JPEG and keeps the picture', () => {
    const scan = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34]
    const jpeg = new Uint8Array([0xff, 0xd8, ...segment(0xe0, text('JFIF\0')), ...segment(0xe1, text('Exif\0\0GPS-SECRET')), ...segment(0xfe, text('COMMENT')), ...segment(0xdb, [0, 1, 2]), ...scan, 0xff, 0xd9, ...text('TRAILER')])
    const result = stripImageMetadata(jpeg)!
    expect(result.mime).toBe('image/jpeg')
    for (const secret of ['GPS-SECRET', 'COMMENT', 'TRAILER']) expect(has(result.bytes, secret)).toBe(false)
    expect([...result.bytes]).toEqual([0xff, 0xd8, ...segment(0xe0, text('JFIF\0')), ...segment(0xdb, [0, 1, 2]), ...scan, 0xff, 0xd9])
  })
  it('removes eXIf and text chunks from a PNG', () => {
    const chunk = (type: string, body: number[]) => [0, 0, 0, body.length, ...text(type), ...body, 0, 0, 0, 0]
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk('IHDR', [1]), ...chunk('eXIf', text('GPS-SECRET')), ...chunk('tEXt', text('WHERE')), ...chunk('IDAT', [9]), ...chunk('IEND', [])])
    const result = stripImageMetadata(png)!
    expect(has(result.bytes, 'GPS-SECRET') || has(result.bytes, 'WHERE')).toBe(false)
    expect(has(result.bytes, 'IDAT')).toBe(true)
  })
  it('removes EXIF from a WebP, clears its flag and fixes the size', () => {
    const chunk = (type: string, body: number[]) => [...text(type), body.length, 0, 0, 0, ...body, ...(body.length % 2 ? [0] : [])]
    const body = [...text('WEBP'), ...chunk('VP8X', [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...chunk('VP8 ', [1, 2]), ...chunk('EXIF', text('GPS-SECRET'))]
    const result = stripImageMetadata(new Uint8Array([...text('RIFF'), body.length, 0, 0, 0, ...body]))!
    expect(has(result.bytes, 'GPS-SECRET')).toBe(false)
    expect(result.bytes[20]).toBe(0)
    expect(result.bytes[4]).toBe(result.bytes.length - 8)
  })
  it('rejects files that are not images', () => {
    expect(stripImageMetadata(new Uint8Array(text('<svg onload=alert(1)></svg>')))).toBeNull()
  })
})
