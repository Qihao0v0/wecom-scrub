export interface ImageDimensions {
  width: number
  height: number
}

const TESTED_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp'])
const OTHER_IMAGE_EXTENSIONS = new Set([
  'avif', 'bmp', 'gif', 'heic', 'heif', 'ico', 'jfif', 'svg', 'tif', 'tiff',
])
const HEADER_READ_LIMIT = 4 * 1024 * 1024

function extensionOf(file: File) {
  return file.name.split('.').pop()?.toLowerCase() ?? ''
}

export function isImageFileCandidate(file: File) {
  const extension = extensionOf(file)
  return file.type.toLowerCase().startsWith('image/') ||
    TESTED_EXTENSIONS.has(extension) || OTHER_IMAGE_EXTENSIONS.has(extension)
}

function hasBytes(bytes: Uint8Array, offset: number, expected: number[]) {
  return expected.every((value, index) => bytes[offset + index] === value)
}

function parsePng(bytes: Uint8Array, view: DataView): ImageDimensions | null {
  if (
    bytes.length < 24 ||
    !hasBytes(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  ) return null
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

function parseJpeg(bytes: Uint8Array, view: DataView): ImageDimensions | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const startOfFrameMarkers = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
  ])
  let offset = 2

  while (offset + 3 < bytes.length) {
    while (offset < bytes.length && bytes[offset] !== 0xff) offset += 1
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) break
    const marker = bytes[offset++]
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > bytes.length) break
    const segmentLength = view.getUint16(offset)
    if (segmentLength < 2 || offset + segmentLength > bytes.length) break
    if (startOfFrameMarkers.has(marker) && segmentLength >= 7) {
      return {
        width: view.getUint16(offset + 5),
        height: view.getUint16(offset + 3),
      }
    }
    offset += segmentLength
  }
  return null
}

function readUint24LittleEndian(bytes: Uint8Array, offset: number) {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
}

function parseWebp(bytes: Uint8Array, view: DataView): ImageDimensions | null {
  if (
    bytes.length < 30 ||
    !hasBytes(bytes, 0, [0x52, 0x49, 0x46, 0x46]) ||
    !hasBytes(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  ) return null

  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
  if (chunk === 'VP8X') {
    return {
      width: readUint24LittleEndian(bytes, 24) + 1,
      height: readUint24LittleEndian(bytes, 27) + 1,
    }
  }
  if (chunk === 'VP8L' && bytes[20] === 0x2f) {
    return {
      width: 1 + bytes[21] + ((bytes[22] & 0x3f) << 8),
      height: 1 + (bytes[22] >> 6) + (bytes[23] << 2) + ((bytes[24] & 0x0f) << 10),
    }
  }
  if (chunk === 'VP8 ' && hasBytes(bytes, 23, [0x9d, 0x01, 0x2a])) {
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
    }
  }
  return null
}

export interface ImageHeaderInspection {
  isTestedFormat: boolean
  dimensions: ImageDimensions | null
}

export async function inspectImageHeader(file: File): Promise<ImageHeaderInspection> {
  const buffer = await file.slice(0, Math.min(file.size, HEADER_READ_LIMIT)).arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const isPng = hasBytes(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const isJpeg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8
  const isWebp = bytes.length >= 12 &&
    hasBytes(bytes, 0, [0x52, 0x49, 0x46, 0x46]) &&
    hasBytes(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  return {
    isTestedFormat: isPng || isJpeg || isWebp,
    dimensions: parsePng(bytes, view) ?? parseJpeg(bytes, view) ?? parseWebp(bytes, view),
  }
}
