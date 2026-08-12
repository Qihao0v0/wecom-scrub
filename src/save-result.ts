export type SaveResult = 'shared' | 'downloaded' | 'opened' | 'cancelled' | 'failed'

type FileShareNavigator = {
  canShare?: (data?: ShareData) => boolean
  share?: (data?: ShareData) => Promise<void>
}

function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
}

function isAppleTouchDevice() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

function isLikelyMobileDevice() {
  return (
    /Android|iPad|iPhone|iPod|Mobile/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 0 && window.innerWidth <= 820)
  )
}

export async function saveResultImage(
  canvas: HTMLCanvasElement,
  fileName: string,
  shareTitle: string,
): Promise<SaveResult> {
  const shareNavigator = navigator as unknown as FileShareNavigator
  const provisionalFile = new File([], fileName, { type: 'image/png' })
  const canShareFile = Boolean(
    isLikelyMobileDevice() &&
      shareNavigator.share &&
      (!shareNavigator.canShare || shareNavigator.canShare({ files: [provisionalFile] })),
  )
  const appleFallbackWindow =
    !canShareFile && isAppleTouchDevice() ? window.open('about:blank', '_blank') : null
  const blob = await canvasToBlob(canvas)
  if (!blob) {
    appleFallbackWindow?.close()
    return 'failed'
  }

  const file = new File([blob], fileName, { type: 'image/png' })
  if (canShareFile && shareNavigator.share) {
    try {
      await shareNavigator.share({ files: [file], title: shareTitle })
      return 'shared'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
    }
  }

  const url = URL.createObjectURL(blob)
  if (isAppleTouchDevice()) {
    if (appleFallbackWindow) {
      appleFallbackWindow.location.replace(url)
    } else {
      const link = document.createElement('a')
      link.href = url
      link.target = '_blank'
      link.rel = 'noopener'
      link.click()
    }
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    return 'opened'
  }

  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  return 'downloaded'
}
