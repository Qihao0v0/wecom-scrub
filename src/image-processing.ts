export type WatermarkMode = 'erase' | 'blur'

export interface ProcessOptions {
  watermarkMode: WatermarkMode
  blurRadius: number
  isMobileScreenshot: boolean
  scrubAvatars: boolean
  scrubNames: boolean
}

interface Rgb {
  r: number
  g: number
  b: number
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
  side: 'left' | 'right'
}

interface TileBackground extends Rgb {
  luminance: number
}

const TILE_SIZE = 64

// PC divider detection looks for the subtle, near-continuous borders between
// the app rail, conversation list, chat content and optional details panel.
// The outer bands are excluded because window borders and controls can also
// create long vertical edges. A detected boundary must cover most sampled
// rows; otherwise conservative legacy bounds reserve the navigation/list
// columns on the left and an optional details panel on the right. Screenshot
// classification uses a lower threshold because it only needs supporting PC
// evidence, while drawing bounds require a majority-row structural border.
const PC_VERTICAL_SAMPLE_START_RATIO = 0.08
const PC_VERTICAL_SAMPLE_END_RATIO = 0.92
const PC_LEFT_SEARCH_START_RATIO = 0.08
const PC_LEFT_SEARCH_END_RATIO = 0.52
const PC_DIVIDER_MINIMUM_ROW_COVERAGE = 0.55
const PC_CLASSIFICATION_MINIMUM_ROW_COVERAGE = 0.42
const PC_FALLBACK_LEFT_RATIO = 0.24
const PC_FALLBACK_RIGHT_RATIO = 0.875
const DIVIDER_MINIMUM_LUMINANCE_DELTA = 2
const DIVIDER_MAXIMUM_LUMINANCE_DELTA = 35

const luminance = (r: number, g: number, b: number) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b

const median = (values: number[]) => {
  if (!values.length) return 243
  values.sort((a, b) => a - b)
  return values[Math.floor(values.length / 2)]
}

function findVerticalDivider(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  endX: number,
) {
  let bestX = startX
  let bestScore = -1
  const yStart = Math.round(height * PC_VERTICAL_SAMPLE_START_RATIO)
  const yEnd = Math.round(height * PC_VERTICAL_SAMPLE_END_RATIO)
  const sampleRows = Math.max(1, Math.ceil((yEnd - yStart) / 4))

  for (let x = startX; x < endX; x += 1) {
    let score = 0
    for (let y = yStart; y < yEnd; y += 4) {
      const offset = (y * width + x) * 4
      const previous = offset - 4
      const delta = Math.abs(
        luminance(data[offset], data[offset + 1], data[offset + 2]) -
          luminance(data[previous], data[previous + 1], data[previous + 2]),
      )
      if (
        delta >= DIVIDER_MINIMUM_LUMINANCE_DELTA &&
        delta <= DIVIDER_MAXIMUM_LUMINANCE_DELTA
      ) score += 1
    }
    if (score > bestScore) {
      bestScore = score
      bestX = x
    }
  }

  return { x: bestX, rate: Math.max(0, bestScore) / sampleRows }
}

export function isMobileWeComScreenshot(imageData: ImageData) {
  const { data, width, height } = imageData
  const sidebarX = Math.min(width - 1, Math.max(1, Math.round(width * 0.025)))
  let blueSamples = 0
  let sidebarSamples = 0

  for (let y = Math.round(height * 0.05); y < Math.round(height * 0.95); y += 4) {
    const offset = (y * width + sidebarX) * 4
    const r = data[offset]
    const g = data[offset + 1]
    const b = data[offset + 2]
    if (b > r + 35 && b > g + 25 && b >= 130) blueSamples += 1
    sidebarSamples += 1
  }
  if (blueSamples / Math.max(sidebarSamples, 1) > 0.22) return false

  if (width > height) {
    const divider = findVerticalDivider(
      data,
      width,
      height,
      Math.round(width * PC_LEFT_SEARCH_START_RATIO),
      Math.round(width * PC_LEFT_SEARCH_END_RATIO),
    )
    if (divider.rate > PC_CLASSIFICATION_MINIMUM_ROW_COVERAGE) return false
  }

  return true
}

function estimateTileBackgrounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
) {
  const columns = Math.ceil(width / TILE_SIZE)
  const rows = Math.ceil(height / TILE_SIZE)
  const tiles: TileBackground[] = []

  for (let tileY = 0; tileY < rows; tileY += 1) {
    for (let tileX = 0; tileX < columns; tileX += 1) {
      const colorBins = new Map<number, { count: number; r: number; g: number; b: number }>()
      const startX = tileX * TILE_SIZE
      const startY = tileY * TILE_SIZE
      const endX = Math.min(width, startX + TILE_SIZE)
      const endY = Math.min(height, startY + TILE_SIZE)

      for (let y = startY; y < endY; y += 4) {
        for (let x = startX; x < endX; x += 4) {
          const offset = (y * width + x) * 4
          const r = data[offset]
          const g = data[offset + 1]
          const b = data[offset + 2]
          const spread = Math.max(r, g, b) - Math.min(r, g, b)
          if (spread <= 16 && luminance(r, g, b) >= 222) {
            const key = (Math.round(r / 4) << 12) | (Math.round(g / 4) << 6) | Math.round(b / 4)
            const bin = colorBins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 }
            bin.count += 1
            bin.r += r
            bin.g += g
            bin.b += b
            colorBins.set(key, bin)
          }
        }
      }

      let dominant = { count: 0, r: 243, g: 243, b: 243 }
      for (const bin of colorBins.values()) {
        if (bin.count > dominant.count) dominant = bin
      }
      const r = dominant.count ? Math.round(dominant.r / dominant.count) : 243
      const g = dominant.count ? Math.round(dominant.g / dominant.count) : 243
      const b = dominant.count ? Math.round(dominant.b / dominant.count) : 243
      tiles.push({ r, g, b, luminance: luminance(r, g, b) })
    }
  }

  return { tiles, columns }
}

function buildWatermarkMask(
  imageData: ImageData,
  backgrounds: ReturnType<typeof estimateTileBackgrounds>,
  isMobile: boolean,
) {
  const { data, width, height } = imageData
  const raw = new Uint8Array(width * height)
  const strongCandidates = new Uint8Array(width * height)
  const protectedPixels = new Uint8Array(width * height)
  const interfacePixels = new Uint8Array(width * height)
  const backgroundLike = new Uint8Array(width * height)
  const connectedBackground = new Uint8Array(width * height)
  const neutralBackgroundSamples: number[] = []

  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      const offset = (y * width + x) * 4
      const r = data[offset]
      const g = data[offset + 1]
      const b = data[offset + 2]
      const value = luminance(r, g, b)
      if (Math.max(r, g, b) - Math.min(r, g, b) <= 18 && value >= 220 && value <= 252) {
        neutralBackgroundSamples.push(value)
      }
    }
  }
  const globalBackground = median(neutralBackgroundSamples)

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4
      const r = data[offset]
      const g = data[offset + 1]
      const b = data[offset + 2]
      const value = luminance(r, g, b)
      const spread = Math.max(r, g, b) - Math.min(r, g, b)
      const isInterfacePixel = value < 190 || spread > 22 || value > globalBackground + 7
      if (isInterfacePixel) interfacePixels[y * width + x] = 1
    }
  }

  const protectionRadius = 3
  const horizontalProtection = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    let count = 0
    for (let x = 0; x <= Math.min(width - 1, protectionRadius); x += 1) {
      count += interfacePixels[y * width + x]
    }
    for (let x = 0; x < width; x += 1) {
      horizontalProtection[y * width + x] = count > 0 ? 1 : 0
      const removeX = x - protectionRadius
      const addX = x + protectionRadius + 1
      if (removeX >= 0) count -= interfacePixels[y * width + removeX]
      if (addX < width) count += interfacePixels[y * width + addX]
    }
  }
  for (let x = 0; x < width; x += 1) {
    let count = 0
    for (let y = 0; y <= Math.min(height - 1, protectionRadius); y += 1) {
      count += horizontalProtection[y * width + x]
    }
    for (let y = 0; y < height; y += 1) {
      protectedPixels[y * width + x] = count > 0 ? 1 : 0
      const removeY = y - protectionRadius
      const addY = y + protectionRadius + 1
      if (removeY >= 0) count -= horizontalProtection[removeY * width + x]
      if (addY < height) count += horizontalProtection[addY * width + x]
    }
  }

  const minimumX = isMobile ? 0 : Math.max(0, findPcContentBounds(data, width, height).left - 2)

  for (let y = 0; y < height; y += 1) {
    for (let x = minimumX; x < width; x += 1) {
      const pixel = y * width + x
      const offset = pixel * 4
      const r = data[offset]
      const g = data[offset + 1]
      const b = data[offset + 2]
      const spread = Math.max(r, g, b) - Math.min(r, g, b)
      if (spread > 18) continue

      const tileIndex =
        Math.floor(y / TILE_SIZE) * backgrounds.columns +
        Math.floor(x / TILE_SIZE)
      const background = backgrounds.tiles[tileIndex]
      if (!background || background.luminance < 231) continue

      const value = luminance(r, g, b)
      const delta = background.luminance - value
      const channelDeltaSpread =
        Math.max(background.r - r, background.g - g, background.b - b) -
        Math.min(background.r - r, background.g - g, background.b - b)

      if (value < 198 || value > background.luminance + 5 || channelDeltaSpread > 15) continue
      backgroundLike[pixel] = 1
      if (delta >= 2 && delta <= 43) raw[pixel] = 1
      if (delta >= 5 && delta <= 43) strongCandidates[pixel] = 1
    }
  }

  const backgroundQueue = new Int32Array(width * height)
  let backgroundHead = 0
  let backgroundTail = 0
  const enqueueBackground = (pixel: number) => {
    if (backgroundLike[pixel] && !connectedBackground[pixel]) {
      connectedBackground[pixel] = 1
      backgroundQueue[backgroundTail++] = pixel
    }
  }

  for (let y = 0; y < height; y += 1) {
    enqueueBackground(y * width + minimumX)
    enqueueBackground(y * width + width - 1)
  }
  for (let x = minimumX; x < width; x += 1) {
    enqueueBackground(x)
    enqueueBackground((height - 1) * width + x)
  }

  while (backgroundHead < backgroundTail) {
    const current = backgroundQueue[backgroundHead++]
    const x = current % width
    const y = Math.floor(current / width)
    if (x > minimumX) enqueueBackground(current - 1)
    if (x + 1 < width) enqueueBackground(current + 1)
    if (y > 0) enqueueBackground(current - width)
    if (y + 1 < height) enqueueBackground(current + width)
  }

  const connectedColorBins = new Map<number, { count: number; r: number; g: number; b: number }>()
  for (let pixel = 0; pixel < connectedBackground.length; pixel += 4) {
    if (!connectedBackground[pixel]) continue
    const offset = pixel * 4
    const r = data[offset]
    const g = data[offset + 1]
    const b = data[offset + 2]
    const key = (Math.round(r / 4) << 12) | (Math.round(g / 4) << 6) | Math.round(b / 4)
    const bin = connectedColorBins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 }
    bin.count += 1
    bin.r += r
    bin.g += g
    bin.b += b
    connectedColorBins.set(key, bin)
  }
  let dominantBackground = { count: 0, r: 243, g: 243, b: 243 }
  for (const bin of connectedColorBins.values()) {
    if (bin.count > dominantBackground.count) dominantBackground = bin
  }
  const backgroundColor: Rgb = {
    r: dominantBackground.count ? Math.round(dominantBackground.r / dominantBackground.count) : 243,
    g: dominantBackground.count ? Math.round(dominantBackground.g / dominantBackground.count) : 243,
    b: dominantBackground.count ? Math.round(dominantBackground.b / dominantBackground.count) : 243,
  }

  for (let pixel = 0; pixel < raw.length; pixel += 1) {
    if (!connectedBackground[pixel] || protectedPixels[pixel]) {
      raw[pixel] = 0
      strongCandidates[pixel] = 0
    }
  }

  const mask = new Uint8Array(raw.length)
  const visited = new Uint8Array(raw.length)
  const queue = new Int32Array(raw.length)
  const maxComponent = Math.max(260, Math.round(width * height * 0.0018))

  for (let start = 0; start < raw.length; start += 1) {
    if (!raw[start] || visited[start]) continue
    let head = 0
    let tail = 0
    let strongCount = 0
    let oversized = false
    queue[tail++] = start
    visited[start] = 1

    while (head < tail) {
      const current = queue[head++]
      strongCount += strongCandidates[current]
      const cx = current % width
      const cy = Math.floor(current / width)
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) continue
          const nx = cx + dx
          const ny = cy + dy
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue
          const next = ny * width + nx
          if (raw[next] && !visited[next]) {
            visited[next] = 1
            queue[tail++] = next
            if (tail > maxComponent) oversized = true
          }
        }
      }
    }

    if (!oversized && tail >= 2 && strongCount > 0) {
      for (let index = 0; index < tail; index += 1) {
        const pixel = queue[index]
        const px = pixel % width
        const py = Math.floor(pixel / width)
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = px + dx
            const ny = py + dy
            if (
              nx >= 0 && nx < width && ny >= 0 && ny < height &&
              !protectedPixels[ny * width + nx]
            ) {
              mask[ny * width + nx] = 1
            }
          }
        }
      }
    }
  }

  // The final watermark row on mobile screenshots can sit very close to the
  // composer. Run a narrow, color-constrained recovery pass with a smaller
  // protection radius so that row is not discarded with the input controls.
  if (isMobile) {
    const startY = Math.round(height * 0.88)
    const endY = Math.min(height, Math.round(height * 0.935))
    for (let y = startY; y < endY; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const pixel = y * width + x
        const offset = pixel * 4
        const r = data[offset]
        const g = data[offset + 1]
        const b = data[offset + 2]
        const spread = Math.max(r, g, b) - Math.min(r, g, b)
        if (spread > 18) continue

        const tileIndex =
          Math.floor(y / TILE_SIZE) * backgrounds.columns +
          Math.floor(x / TILE_SIZE)
        const background = backgrounds.tiles[tileIndex]
        if (!background || background.luminance < 231) continue

        const value = luminance(r, g, b)
        const delta = background.luminance - value
        const channelDeltaSpread =
          Math.max(background.r - r, background.g - g, background.b - b) -
          Math.min(background.r - r, background.g - g, background.b - b)
        if (value < 198 || delta < 2 || delta > 43 || channelDeltaSpread > 15) continue

        let nearInterface = false
        for (let dy = -3; dy <= 3 && !nearInterface; dy += 1) {
          for (let dx = -3; dx <= 3; dx += 1) {
            const nx = x + dx
            const ny = y + dy
            if (
              nx >= 0 && nx < width && ny >= 0 && ny < height &&
              interfacePixels[ny * width + nx]
            ) {
              nearInterface = true
              break
            }
          }
        }
        if (nearInterface) continue

        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx
            const ny = y + dy
            if (
              nx >= 0 && nx < width && ny >= startY && ny < endY &&
              !interfacePixels[ny * width + nx]
            ) {
              mask[ny * width + nx] = 1
            }
          }
        }
      }
    }
  }

  return { mask, protectedPixels, backgroundColor }
}

function eraseWatermark(
  imageData: ImageData,
  mask: Uint8Array,
  background: Rgb,
) {
  const { data, width, height } = imageData
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x
      if (!mask[pixel]) continue
      const offset = pixel * 4
      data[offset] = background.r
      data[offset + 1] = background.g
      data[offset + 2] = background.b
    }
  }
}

let canvasFilterSupported: boolean | null = null

function supportsCanvasFilter() {
  if (canvasFilterSupported !== null) return canvasFilterSupported
  const source = document.createElement('canvas')
  source.width = 5
  source.height = 1
  source.getContext('2d')!.fillRect(2, 0, 1, 1)
  const target = document.createElement('canvas')
  target.width = 5
  target.height = 1
  const context = target.getContext('2d', { willReadFrequently: true })!
  context.filter = 'blur(2px)'
  context.drawImage(source, 0, 0)
  canvasFilterSupported = context.getImageData(1, 0, 1, 1).data[3] > 0
  return canvasFilterSupported
}

function softwareBoxBlur(imageData: ImageData, radius: number) {
  const { data, width, height } = imageData
  const horizontal = new Uint8ClampedArray(data.length)
  const result = new Uint8ClampedArray(data.length)

  for (let y = 0; y < height; y += 1) {
    for (let channel = 0; channel < 4; channel += 1) {
      let sum = 0
      for (let x = 0; x <= Math.min(width - 1, radius); x += 1) {
        sum += data[(y * width + x) * 4 + channel]
      }
      for (let x = 0; x < width; x += 1) {
        const start = Math.max(0, x - radius)
        const end = Math.min(width - 1, x + radius)
        horizontal[(y * width + x) * 4 + channel] = Math.round(sum / (end - start + 1))
        const removeX = x - radius
        const addX = x + radius + 1
        if (removeX >= 0) sum -= data[(y * width + removeX) * 4 + channel]
        if (addX < width) sum += data[(y * width + addX) * 4 + channel]
      }
    }
  }

  for (let x = 0; x < width; x += 1) {
    for (let channel = 0; channel < 4; channel += 1) {
      let sum = 0
      for (let y = 0; y <= Math.min(height - 1, radius); y += 1) {
        sum += horizontal[(y * width + x) * 4 + channel]
      }
      for (let y = 0; y < height; y += 1) {
        const start = Math.max(0, y - radius)
        const end = Math.min(height - 1, y + radius)
        result[(y * width + x) * 4 + channel] = Math.round(sum / (end - start + 1))
        const removeY = y - radius
        const addY = y + radius + 1
        if (removeY >= 0) sum -= horizontal[(removeY * width + x) * 4 + channel]
        if (addY < height) sum += horizontal[(addY * width + x) * 4 + channel]
      }
    }
  }

  return result
}

function drawMaskedBlur(
  output: HTMLCanvasElement,
  source: HTMLCanvasElement,
  sourceImageData: ImageData,
  mask: Uint8Array,
  protectedPixels: Uint8Array,
  radius: number,
) {
  const { width, height } = output
  const effectiveRadius = Math.max(2, Math.round(radius * Math.max(1, width / 1200)))
  const expansion = Math.max(3, Math.round(effectiveRadius * 1.35))
  const horizontal = new Uint8Array(mask.length)
  const expandedMask = new Uint8Array(mask.length)

  for (let y = 0; y < height; y += 1) {
    let active = 0
    for (let x = 0; x <= Math.min(width - 1, expansion); x += 1) {
      active += mask[y * width + x]
    }
    for (let x = 0; x < width; x += 1) {
      horizontal[y * width + x] = active > 0 ? 1 : 0
      const removeX = x - expansion
      const addX = x + expansion + 1
      if (removeX >= 0) active -= mask[y * width + removeX]
      if (addX < width) active += mask[y * width + addX]
    }
  }

  for (let x = 0; x < width; x += 1) {
    let active = 0
    for (let y = 0; y <= Math.min(height - 1, expansion); y += 1) {
      active += horizontal[y * width + x]
    }
    for (let y = 0; y < height; y += 1) {
      expandedMask[y * width + x] = active > 0 ? 1 : 0
      const removeY = y - expansion
      const addY = y + expansion + 1
      if (removeY >= 0) active -= horizontal[removeY * width + x]
      if (addY < height) active += horizontal[addY * width + x]
    }
  }

  const protectionRadius = effectiveRadius
  const horizontalProtection = new Uint8Array(protectedPixels.length)
  const blurProtection = new Uint8Array(protectedPixels.length)
  for (let y = 0; y < height; y += 1) {
    let active = 0
    for (let x = 0; x <= Math.min(width - 1, protectionRadius); x += 1) {
      active += protectedPixels[y * width + x]
    }
    for (let x = 0; x < width; x += 1) {
      horizontalProtection[y * width + x] = active > 0 ? 1 : 0
      const removeX = x - protectionRadius
      const addX = x + protectionRadius + 1
      if (removeX >= 0) active -= protectedPixels[y * width + removeX]
      if (addX < width) active += protectedPixels[y * width + addX]
    }
  }
  for (let x = 0; x < width; x += 1) {
    let active = 0
    for (let y = 0; y <= Math.min(height - 1, protectionRadius); y += 1) {
      active += horizontalProtection[y * width + x]
    }
    for (let y = 0; y < height; y += 1) {
      const pixel = y * width + x
      blurProtection[pixel] = active > 0 ? 1 : 0
      if (blurProtection[pixel]) expandedMask[pixel] = 0
      const removeY = y - protectionRadius
      const addY = y + protectionRadius + 1
      if (removeY >= 0) active -= horizontalProtection[removeY * width + x]
      if (addY < height) active += horizontalProtection[addY * width + x]
    }
  }

  if (!supportsCanvasFilter()) {
    const blurredData = softwareBoxBlur(sourceImageData, effectiveRadius)
    for (let pixel = 0; pixel < expandedMask.length; pixel += 1) {
      if (expandedMask[pixel]) continue
      const offset = pixel * 4
      blurredData[offset] = sourceImageData.data[offset]
      blurredData[offset + 1] = sourceImageData.data[offset + 1]
      blurredData[offset + 2] = sourceImageData.data[offset + 2]
      blurredData[offset + 3] = sourceImageData.data[offset + 3]
    }
    output.getContext('2d')!.putImageData(new ImageData(blurredData, width, height), 0, 0)
    return
  }

  const blurred = document.createElement('canvas')
  blurred.width = width
  blurred.height = height
  const blurredContext = blurred.getContext('2d')!
  blurredContext.filter = `blur(${effectiveRadius}px)`
  blurredContext.drawImage(source, 0, 0)

  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = width
  maskCanvas.height = height
  const maskContext = maskCanvas.getContext('2d')!
  const maskImage = maskContext.createImageData(width, height)
  for (let pixel = 0; pixel < expandedMask.length; pixel += 1) {
    maskImage.data[pixel * 4 + 3] = expandedMask[pixel] ? 255 : 0
  }
  maskContext.putImageData(maskImage, 0, 0)

  blurredContext.globalCompositeOperation = 'destination-in'
  blurredContext.drawImage(maskCanvas, 0, 0)
  output.getContext('2d')!.drawImage(blurred, 0, 0)
}

function detectRowsInStrip(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number,
) {
  const active: boolean[] = []
  for (let y = yStart; y < yEnd; y += 1) {
    let foreground = 0
    let sampled = 0
    for (let x = xStart; x < xEnd; x += 2) {
      const offset = (y * width + x) * 4
      const r = data[offset]
      const g = data[offset + 1]
      const b = data[offset + 2]
      const value = luminance(r, g, b)
      const spread = Math.max(r, g, b) - Math.min(r, g, b)
      if (value < 205 || spread > 28) foreground += 1
      sampled += 1
    }
    active.push(foreground / Math.max(sampled, 1) > 0.24)
  }

  const groups: Array<{ start: number; end: number }> = []
  let start = -1
  let gap = 0
  for (let index = 0; index <= active.length; index += 1) {
    if (active[index]) {
      if (start < 0) start = index
      gap = 0
    } else if (start >= 0) {
      gap += 1
      if (gap > 3 || index === active.length) {
        groups.push({ start: yStart + start, end: yStart + index - gap + 1 })
        start = -1
        gap = 0
      }
    }
  }
  return groups
}

function findPcContentBounds(data: Uint8ClampedArray, width: number, height: number) {
  const leftDivider = findVerticalDivider(
    data,
    width,
    height,
    Math.round(width * PC_LEFT_SEARCH_START_RATIO),
    Math.round(width * PC_LEFT_SEARCH_END_RATIO),
  )
  return {
    left: leftDivider.rate >= PC_DIVIDER_MINIMUM_ROW_COVERAGE
      ? leftDivider.x
      : Math.round(width * PC_FALLBACK_LEFT_RATIO),
    right: Math.round(width * PC_FALLBACK_RIGHT_RATIO),
  }
}

function detectAvatars(imageData: ImageData, isMobile: boolean): Rect[] {
  const { data, width, height } = imageData
  const size = Math.round(width * (isMobile ? 0.095 : 0.041))
  const minimumHeight = size * 0.58
  const maximumHeight = size * 1.5
  const yStart = Math.round(height * (isMobile ? 0.095 : 0.08))
  const yEnd = Math.round(height * (isMobile ? 0.93 : 0.89))
  const strips = isMobile
    ? [
        { xStart: Math.round(width * 0.015), xEnd: Math.round(width * 0.125), side: 'left' as const },
        { xStart: Math.round(width * 0.87), xEnd: Math.round(width * 0.99), side: 'right' as const },
      ]
    : (() => {
        const divider = findPcContentBounds(data, width, height).left
        return [
          {
            xStart: divider + Math.round(width * 0.008),
            xEnd: divider + Math.round(width * 0.062),
            side: 'left' as const,
          },
          {
            xStart: Math.round(width * 0.92),
            xEnd: Math.round(width * 0.985),
            side: 'right' as const,
          },
        ]
      })()

  const rectangles: Rect[] = []
  for (const strip of strips) {
    const groups = detectRowsInStrip(
      data,
      width,
      height,
      strip.xStart,
      strip.xEnd,
      yStart,
      yEnd,
    )
    for (const group of groups) {
      const groupHeight = group.end - group.start
      if (groupHeight < minimumHeight || groupHeight > maximumHeight) continue
      const centerY = (group.start + group.end) / 2
      const x =
        strip.side === 'left'
          ? strip.xStart + Math.round((strip.xEnd - strip.xStart - size) / 2)
          : strip.xEnd - size
      rectangles.push({
        x: Math.max(0, x),
        y: Math.max(0, Math.round(centerY - size / 2)),
        width: size,
        height: size,
        side: strip.side,
      })
    }
  }
  return rectangles
}

function hasSenderName(imageData: ImageData, avatar: Rect) {
  if (avatar.side !== 'left') return false
  const { data, width, height } = imageData
  const startX = Math.min(width - 1, avatar.x + avatar.width + Math.round(avatar.width * 0.2))
  const endX = Math.min(width, startX + Math.round(width * 0.35))
  const startY = Math.max(0, avatar.y - Math.round(avatar.height * 0.2))
  const endY = Math.min(height, avatar.y + Math.round(avatar.height * 0.33))
  let darkPixels = 0
  let sampled = 0
  for (let y = startY; y < endY; y += 2) {
    for (let x = startX; x < endX; x += 2) {
      const offset = (y * width + x) * 4
      if (luminance(data[offset], data[offset + 1], data[offset + 2]) < 176) {
        darkPixels += 1
      }
      sampled += 1
    }
  }
  return darkPixels / Math.max(sampled, 1) > 0.012
}

function blurRectangle(canvas: HTMLCanvasElement, rectangle: Omit<Rect, 'side'>, radius: number) {
  if (!supportsCanvasFilter()) {
    pixelateRectangle(canvas, { ...rectangle, side: 'left' })
    return
  }
  const context = canvas.getContext('2d')!
  const padding = Math.ceil(radius * 2)
  const sx = Math.max(0, rectangle.x - padding)
  const sy = Math.max(0, rectangle.y - padding)
  const sw = Math.min(canvas.width - sx, rectangle.width + padding * 2)
  const sh = Math.min(canvas.height - sy, rectangle.height + padding * 2)
  if (sw <= 0 || sh <= 0) return
  const temporary = document.createElement('canvas')
  temporary.width = sw
  temporary.height = sh
  const tempContext = temporary.getContext('2d')!
  tempContext.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh)
  context.save()
  context.beginPath()
  context.rect(rectangle.x, rectangle.y, rectangle.width, rectangle.height)
  context.clip()
  context.filter = `blur(${radius}px)`
  context.drawImage(temporary, sx, sy)
  context.restore()
}

function pixelateRectangle(canvas: HTMLCanvasElement, rectangle: Rect) {
  const context = canvas.getContext('2d')!
  const block = Math.max(6, Math.round(rectangle.width / 10))
  const smallWidth = Math.max(1, Math.ceil(rectangle.width / block))
  const smallHeight = Math.max(1, Math.ceil(rectangle.height / block))
  const temporary = document.createElement('canvas')
  temporary.width = smallWidth
  temporary.height = smallHeight
  const tempContext = temporary.getContext('2d')!
  tempContext.imageSmoothingEnabled = false
  tempContext.drawImage(
    canvas,
    rectangle.x,
    rectangle.y,
    rectangle.width,
    rectangle.height,
    0,
    0,
    smallWidth,
    smallHeight,
  )
  context.save()
  context.imageSmoothingEnabled = false
  context.drawImage(
    temporary,
    0,
    0,
    smallWidth,
    smallHeight,
    rectangle.x,
    rectangle.y,
    rectangle.width,
    rectangle.height,
  )
  context.restore()
}

export function processScreenshot(
  source: HTMLCanvasElement,
  output: HTMLCanvasElement,
  options: ProcessOptions,
) {
  output.width = source.width
  output.height = source.height
  const sourceContext = source.getContext('2d', { willReadFrequently: true })!
  const outputContext = output.getContext('2d')!
  const original = sourceContext.getImageData(0, 0, source.width, source.height)
  const working = new ImageData(new Uint8ClampedArray(original.data), source.width, source.height)
  const backgrounds = estimateTileBackgrounds(working.data, source.width, source.height)
  const detection = buildWatermarkMask(working, backgrounds, options.isMobileScreenshot)

  if (options.watermarkMode === 'erase') {
    eraseWatermark(working, detection.mask, detection.backgroundColor)
    outputContext.putImageData(working, 0, 0)
  } else {
    outputContext.drawImage(source, 0, 0)
    drawMaskedBlur(
      output,
      source,
      original,
      detection.mask,
      detection.protectedPixels,
      options.blurRadius,
    )
  }

  if (options.scrubAvatars || options.scrubNames) {
    const avatars = detectAvatars(original, options.isMobileScreenshot)
    for (const avatar of avatars) {
      if (options.scrubAvatars) pixelateRectangle(output, avatar)
      if (options.scrubNames && hasSenderName(original, avatar)) {
        blurRectangle(
          output,
          {
            x: avatar.x + avatar.width + Math.round(avatar.width * 0.15),
            y: Math.max(0, avatar.y - Math.round(avatar.height * 0.18)),
            width: Math.min(
              Math.round(source.width * 0.38),
              source.width - avatar.x - avatar.width,
            ),
            height: Math.round(avatar.height * 0.52),
          },
          Math.max(5, Math.round(avatar.height * 0.1)),
        )
      }
    }
  }
}
