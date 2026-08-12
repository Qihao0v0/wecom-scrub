import './style.css'
import { inspectImageHeader, isImageFileCandidate } from './image-file'
import { isMobileWeComScreenshot, processScreenshot, type ProcessOptions, type WatermarkMode } from './image-processing'
import { saveResultImage } from './save-result'

const copy = {
  brand: 'Wecom Scrub',
  tagline: 'Wecom Scrub - 某软件截图打码工具',
  navInput: '图片输入',
  navResult: '结果',
  title: 'Wecom Scrub',
  intro: '图片在浏览器本地处理。',
  accuracyWarning: '自动打码水印不一定准确，请自行重新检查。',
  inputHeading: '上传图片',
  drop: '可选择、拖入或粘贴单张截图',
  choose: '选择本地图片按钮',
  fileHelp: '支持 PNG、JPG 和 WebP',
  settingsHeading: '设置',
  watermarkLegend: '水印处理方式',
  erase: '填充为背景色',
  blur: '高斯模糊',
  blurStrength: '模糊强度',
  privacyLegend: '隐私处理[WIP]',
  privacyWarning: '不推荐使用，只能打码少量个人信息',
  privacyPcUnavailable: '暂不支持 PC 端截图头像与名称处理',
  avatar: '头像打码开关标签',
  name: '发送者名称打码开关；注意：不处理消息内部人名',
  process: '生成处理结果',
  reset: '清除当前图片并恢复初始状态',
  previewHeading: '图片预览',
  sourceCaption: '原始图片',
  resultCaption: '处理结果',
  empty: '尚未选择图片',
  download: '保存处理后图片',
  shareTitle: '处理后的截图',
  savedStatus: '已保存处理结果',
  openedStatus: '已打开处理结果，请长按图片保存',
  saveErrorStatus: '保存失败，请重试',
  idleStatus: '请选择图片',
  loadedStatus: '图片已载入，可调整设置',
  processingStatus: '正在生成处理结果',
  doneStatus: '处理完成，请检查并保存',
  errorStatus: '图片读取或处理失败',
  largeImageConfirm: '图片尺寸较大，处理时可能卡顿或被浏览器终止。是否继续？',
  unknownImageSizeConfirm: '无法预先读取图片尺寸，处理时可能卡顿或被浏览器终止。是否继续？',
  untestedFormatConfirm: '你输入的文件格式未经测试，存在效果不佳的风险。是否继续？',
  footer: '图片在浏览器本地处理。',
  fileAria: '选择本地图片',
  sourceAria: '原始图片',
  resultAria: '处理结果',
}

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <nav class="navbar" title="${copy.brand}">
    <div class="navbar-inner">
      <a class="navbar-brand" href="#top"><span>(</span><strong>${copy.brand}</strong><span>)</span></a>
      <span class="navbar-text">${copy.tagline}</span>
      <div class="navbar-nav">
        <a href="#input">${copy.navInput}</a>
        <a href="#result">${copy.navResult}</a>
      </div>
    </div>
  </nav>

  <main id="top">
    <section class="container intro-section">
      <h1>${copy.title}</h1>
      <p class="lead">${copy.intro}<strong>${copy.accuracyWarning}</strong></p>
    </section>

    <section class="tool-section" id="input">
      <div class="container tool-grid">
        <div>
          <h2>${copy.inputHeading}</h2>
          <div class="drop-zone" id="drop-zone" tabindex="0" role="button">
            <p>${copy.drop}</p>
            <button class="button button-primary" id="choose-button" type="button">${copy.choose}</button>
            <small>${copy.fileHelp}</small>
            <input id="file-input" type="file" accept="image/png,image/jpeg,image/webp" aria-label="${copy.fileAria}" />
          </div>
          <p class="file-meta" id="file-meta"></p>
        </div>

        <form id="options-form">
          <h2>${copy.settingsHeading}</h2>
          <fieldset>
            <legend>${copy.watermarkLegend}</legend>
            <label><input type="radio" name="watermark-mode" value="erase" checked /> ${copy.erase}</label>
            <label><input type="radio" name="watermark-mode" value="blur" /> ${copy.blur}</label>
            <label class="range-row" id="blur-row" hidden>
              <span>${copy.blurStrength}</span>
              <input id="blur-radius" type="range" min="2" max="14" value="6" />
              <output id="blur-value">6</output>
            </label>
          </fieldset>
          <fieldset>
            <legend class="privacy-legend"><span>${copy.privacyLegend}</span> <strong>${copy.privacyWarning}</strong></legend>
            <label><input id="scrub-avatars" type="checkbox" /> ${copy.avatar}</label>
            <label><input id="scrub-names" type="checkbox" /> ${copy.name}</label>
            <small class="field-hint" id="privacy-hint" hidden>${copy.privacyPcUnavailable}</small>
          </fieldset>
          <div class="button-row">
            <button class="button button-primary" id="process-button" type="submit" disabled>${copy.process}</button>
            <button class="button button-secondary" id="reset-button" type="button" disabled>${copy.reset}</button>
          </div>
        </form>
      </div>
    </section>

    <section class="container preview-section" id="result">
      <h2>${copy.previewHeading}</h2>
      <p id="status" class="status" aria-live="polite">${copy.idleStatus}</p>
      <div class="preview-grid" id="preview-grid">
        <figure>
          <figcaption>${copy.sourceCaption}</figcaption>
          <div class="canvas-frame"><canvas id="source-canvas" aria-label="${copy.sourceAria}"></canvas><span class="empty-state">${copy.empty}</span></div>
        </figure>
        <figure>
          <figcaption>${copy.resultCaption}</figcaption>
          <div class="canvas-frame"><canvas id="result-canvas" aria-label="${copy.resultAria}"></canvas><span class="empty-state">${copy.empty}</span></div>
        </figure>
      </div>
      <button class="button button-primary" id="download-button" type="button" disabled>${copy.download}</button>
    </section>
  </main>

  <footer><div class="container">${copy.footer}<strong>${copy.accuracyWarning}</strong></div></footer>
`

const fileInput = document.querySelector<HTMLInputElement>('#file-input')!
const chooseButton = document.querySelector<HTMLButtonElement>('#choose-button')!
const processButton = document.querySelector<HTMLButtonElement>('#process-button')!
const resetButton = document.querySelector<HTMLButtonElement>('#reset-button')!
const downloadButton = document.querySelector<HTMLButtonElement>('#download-button')!
const sourceCanvas = document.querySelector<HTMLCanvasElement>('#source-canvas')!
const resultCanvas = document.querySelector<HTMLCanvasElement>('#result-canvas')!
const status = document.querySelector<HTMLParagraphElement>('#status')!
const fileMeta = document.querySelector<HTMLParagraphElement>('#file-meta')!
const dropZone = document.querySelector<HTMLDivElement>('#drop-zone')!
const optionsForm = document.querySelector<HTMLFormElement>('#options-form')!
const blurRadius = document.querySelector<HTMLInputElement>('#blur-radius')!
const blurValue = document.querySelector<HTMLOutputElement>('#blur-value')!
const scrubAvatars = document.querySelector<HTMLInputElement>('#scrub-avatars')!
const scrubNames = document.querySelector<HTMLInputElement>('#scrub-names')!
const privacyHint = document.querySelector<HTMLElement>('#privacy-hint')!

let currentFileName = 'wecom-scrub.png'
let objectUrl: string | null = null
let pendingObjectUrl: string | null = null
let isMobileScreenshot = false
let currentImageLargeSizeConfirmed = false
let loadRequestId = 0

const LARGE_IMAGE_PIXEL_COUNT = 6_000_000

interface FilePreflightResult {
  largeSizeConfirmed: boolean
}

function confirmLargeImageProcessing() {
  if (sourceCanvas.width * sourceCanvas.height <= LARGE_IMAGE_PIXEL_COUNT) return true
  if (currentImageLargeSizeConfirmed) return true
  currentImageLargeSizeConfirmed = window.confirm(copy.largeImageConfirm)
  return currentImageLargeSizeConfirmed
}

function releasePendingObjectUrl(url: string) {
  URL.revokeObjectURL(url)
  if (pendingObjectUrl === url) pendingObjectUrl = null
}

async function confirmFileBeforeDecode(
  file: File,
  requestId: number,
): Promise<FilePreflightResult | null> {
  if (!isImageFileCandidate(file)) {
    if (requestId === loadRequestId) {
      status.textContent = copy.errorStatus
      status.className = 'status failure'
    }
    return null
  }

  let inspection: Awaited<ReturnType<typeof inspectImageHeader>>
  try {
    inspection = await inspectImageHeader(file)
  } catch {
    if (requestId !== loadRequestId) return null
    return window.confirm(copy.unknownImageSizeConfirm)
      ? { largeSizeConfirmed: true }
      : null
  }
  if (requestId !== loadRequestId) return null
  if (!inspection.isTestedFormat) {
    return window.confirm(copy.untestedFormatConfirm)
      ? { largeSizeConfirmed: false }
      : null
  }
  if (!inspection.dimensions) {
    return window.confirm(copy.unknownImageSizeConfirm)
      ? { largeSizeConfirmed: true }
      : null
  }
  if (inspection.dimensions.width * inspection.dimensions.height > LARGE_IMAGE_PIXEL_COUNT) {
    return window.confirm(copy.largeImageConfirm)
      ? { largeSizeConfirmed: true }
      : null
  }
  return { largeSizeConfirmed: false }
}

function setPrivacyAvailability(isMobile: boolean) {
  isMobileScreenshot = isMobile
  scrubAvatars.disabled = !isMobile
  scrubNames.disabled = !isMobile
  if (!isMobile) {
    scrubAvatars.checked = false
    scrubNames.checked = false
  }
  privacyHint.hidden = isMobile
  scrubAvatars.closest('label')!.classList.toggle('disabled-option', !isMobile)
  scrubNames.closest('label')!.classList.toggle('disabled-option', !isMobile)
}

function setCanvasState(hasSource: boolean, hasResult: boolean) {
  sourceCanvas.parentElement!.classList.toggle('has-image', hasSource)
  resultCanvas.parentElement!.classList.toggle('has-image', hasResult)
}

async function loadFile(file: File) {
  const requestId = ++loadRequestId
  if (pendingObjectUrl) releasePendingObjectUrl(pendingObjectUrl)
  const preflight = await confirmFileBeforeDecode(file, requestId)
  if (!preflight || requestId !== loadRequestId) return

  const nextObjectUrl = URL.createObjectURL(file)
  pendingObjectUrl = nextObjectUrl
  const image = new Image()
  image.decoding = 'async'
  image.src = nextObjectUrl

  try {
    await image.decode()
    if (requestId !== loadRequestId) {
      releasePendingObjectUrl(nextObjectUrl)
      return
    }
    let requestLargeSizeConfirmed = preflight.largeSizeConfirmed
    if (
      image.naturalWidth * image.naturalHeight > LARGE_IMAGE_PIXEL_COUNT &&
      !requestLargeSizeConfirmed
    ) {
      requestLargeSizeConfirmed = window.confirm(copy.largeImageConfirm)
      if (!requestLargeSizeConfirmed) {
        releasePendingObjectUrl(nextObjectUrl)
        return
      }
    }
    const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true })!
    sourceCanvas.width = image.naturalWidth
    sourceCanvas.height = image.naturalHeight
    sourceContext.drawImage(image, 0, 0)
    const sourceImageData = sourceContext.getImageData(
      0,
      0,
      sourceCanvas.width,
      sourceCanvas.height,
    )
    setPrivacyAvailability(isMobileWeComScreenshot(sourceImageData))
    resultCanvas.width = image.naturalWidth
    resultCanvas.height = image.naturalHeight
    resultCanvas.getContext('2d')!.clearRect(0, 0, resultCanvas.width, resultCanvas.height)
    currentImageLargeSizeConfirmed = requestLargeSizeConfirmed
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = nextObjectUrl
    pendingObjectUrl = null
    currentFileName = `${file.name.replace(/\.[^.]+$/, '')}-scrubbed.png`
    fileMeta.textContent = `${file.name} · ${image.naturalWidth} × ${image.naturalHeight} · ${Math.round(file.size / 1024)} KB`
    processButton.disabled = false
    resetButton.disabled = false
    downloadButton.disabled = true
    status.textContent = copy.loadedStatus
    status.className = 'status success'
    setCanvasState(true, false)
  } catch {
    releasePendingObjectUrl(nextObjectUrl)
    if (requestId !== loadRequestId) return
    status.textContent = copy.errorStatus
    status.className = 'status failure'
  }
}

function getOptions(): ProcessOptions {
  const watermarkMode = new FormData(optionsForm).get('watermark-mode') as WatermarkMode
  return {
    watermarkMode,
    blurRadius: Number(blurRadius.value),
    isMobileScreenshot,
    scrubAvatars: isMobileScreenshot && scrubAvatars.checked,
    scrubNames: isMobileScreenshot && scrubNames.checked,
  }
}

function reset() {
  loadRequestId += 1
  if (pendingObjectUrl) releasePendingObjectUrl(pendingObjectUrl)
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = null
  currentImageLargeSizeConfirmed = false
  fileInput.value = ''
  sourceCanvas.width = 0
  sourceCanvas.height = 0
  resultCanvas.width = 0
  resultCanvas.height = 0
  fileMeta.textContent = ''
  processButton.disabled = true
  resetButton.disabled = true
  downloadButton.disabled = true
  setPrivacyAvailability(false)
  status.textContent = copy.idleStatus
  status.className = 'status'
  setCanvasState(false, false)
}

chooseButton.addEventListener('click', () => fileInput.click())
dropZone.addEventListener('keydown', (event) => {
  if (event.target !== dropZone || (event.key !== 'Enter' && event.key !== ' ')) return
  event.preventDefault()
  fileInput.click()
})
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0]
  if (file) {
    fileInput.value = ''
    void loadFile(file)
  }
})

for (const eventName of ['dragenter', 'dragover']) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault()
    dropZone.classList.add('dragging')
  })
}

for (const eventName of ['dragleave', 'drop']) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault()
    dropZone.classList.remove('dragging')
  })
}

dropZone.addEventListener('drop', (event) => {
  const file = event.dataTransfer?.files[0]
  if (file) void loadFile(file)
})

document.addEventListener('paste', (event) => {
  const file = Array.from(event.clipboardData?.files ?? []).find(isImageFileCandidate)
  if (file) void loadFile(file)
})

optionsForm.addEventListener('submit', (event) => {
  event.preventDefault()
  if (!sourceCanvas.width) return
  if (!confirmLargeImageProcessing()) return
  status.textContent = copy.processingStatus
  status.className = 'status'
  processButton.disabled = true
  requestAnimationFrame(() => {
    try {
      processScreenshot(sourceCanvas, resultCanvas, getOptions())
      setCanvasState(true, true)
      downloadButton.disabled = false
      status.textContent = copy.doneStatus
      status.className = 'status success'
    } catch {
      status.textContent = copy.errorStatus
      status.className = 'status failure'
    } finally {
      processButton.disabled = false
    }
  })
})

resetButton.addEventListener('click', reset)
blurRadius.addEventListener('input', () => {
  blurValue.value = blurRadius.value
})

optionsForm.addEventListener('change', () => {
  const selectedMode = new FormData(optionsForm).get('watermark-mode')
  document.querySelector<HTMLElement>('#blur-row')!.hidden = selectedMode !== 'blur'
})

downloadButton.addEventListener('click', async () => {
  const result = await saveResultImage(resultCanvas, currentFileName, copy.shareTitle)
  if (result === 'shared' || result === 'downloaded') {
    status.textContent = copy.savedStatus
    status.className = 'status success'
  } else if (result === 'opened') {
    status.textContent = copy.openedStatus
    status.className = 'status success'
  } else if (result === 'failed') {
    status.textContent = copy.saveErrorStatus
    status.className = 'status failure'
  }
})

setPrivacyAvailability(false)
