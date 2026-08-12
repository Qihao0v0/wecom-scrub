import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

async function loadTypeScriptModule(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`)
}

const { inspectImageHeader } = await loadTypeScriptModule('../src/image-file.ts')

function asFile(bytes, name, type = '') {
  const blob = new Blob([bytes], { type })
  Object.defineProperty(blob, 'name', { value: name })
  return blob
}

test('reads dimensions from tested image magic bytes', async () => {
  const png = new Uint8Array(24)
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const pngView = new DataView(png.buffer)
  pngView.setUint32(16, 1200)
  pngView.setUint32(20, 2670)

  const jpeg = new Uint8Array(21)
  jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08])
  const jpegView = new DataView(jpeg.buffer)
  jpegView.setUint16(7, 1300)
  jpegView.setUint16(9, 2252)

  const webp = new Uint8Array(30)
  webp.set([0x52, 0x49, 0x46, 0x46], 0)
  webp.set([0x57, 0x45, 0x42, 0x50], 8)
  webp.set([0x56, 0x50, 0x38, 0x58], 12)
  webp.set([36, 0, 0, 22, 0, 0], 24)

  assert.deepEqual(await inspectImageHeader(asFile(png, 'sample.bin')), {
    isTestedFormat: true,
    dimensions: { width: 1200, height: 2670 },
  })
  assert.deepEqual(await inspectImageHeader(asFile(jpeg, 'sample.bin')), {
    isTestedFormat: true,
    dimensions: { width: 2252, height: 1300 },
  })
  assert.deepEqual(await inspectImageHeader(asFile(webp, 'sample.bin')), {
    isTestedFormat: true,
    dimensions: { width: 37, height: 23 },
  })
})

test('does not trust MIME type or extension without tested magic bytes', async () => {
  const disguisedGif = asFile(
    new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]),
    'renamed.png',
    'image/png',
  )
  assert.deepEqual(await inspectImageHeader(disguisedGif), {
    isTestedFormat: false,
    dimensions: null,
  })
})

test('recognizes a tested signature even when dimensions are unavailable', async () => {
  const truncatedJpeg = asFile(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 'sample.jpg')
  assert.deepEqual(await inspectImageHeader(truncatedJpeg), {
    isTestedFormat: true,
    dimensions: null,
  })
})
