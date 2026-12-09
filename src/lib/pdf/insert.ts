/**
 * 페이지 추출·분할·삽입·워터마크 순수 함수 (pdf-lib) — P2-5 / P2-8
 *
 * 모든 함수는 `Uint8Array → Promise<Uint8Array>` 순수 함수.
 * pdf-lib는 0-based 페이지 인덱스를 사용한다.
 *
 * manipulator.ts(삭제/순서/병합/회전)와 분리해 파일 비대화를 방지한다.
 * (코딩 규칙: 800줄 이내, 도메인별 분할)
 */

import { PDFDocument, StandardFonts, degrees, rgb, type PDFImage } from 'pdf-lib'

/** A4 기본 크기 (pt) — 빈 페이지 size 미지정 시 폴백 */
const A4: { width: number; height: number } = { width: 595.28, height: 841.89 }

/**
 * 선택한 페이지 인덱스들만 가진 새 PDF를 생성한다 (추출/분할).
 *
 * - 분할은 "연속 범위 추출"로 커버된다(호출 측이 범위 인덱스 배열 전달).
 * - pageIndices의 순서가 결과 PDF의 페이지 순서를 결정한다.
 *
 * @param bytes 원본 PDF 바이트
 * @param pageIndices 추출할 0-based 인덱스 배열(순서 보존, 중복 자동 제거)
 * @returns 선택 페이지만 가진 새 PDF 바이트
 */
export async function extractPages(
  bytes: Uint8Array,
  pageIndices: number[],
): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: false })
  const pageCount = src.getPageCount()

  // 순서 보존하며 중복 제거 + 범위 검증
  const seen = new Set<number>()
  const valid: number[] = []
  for (const i of pageIndices) {
    if (i >= 0 && i < pageCount && !seen.has(i)) {
      seen.add(i)
      valid.push(i)
    }
  }

  if (valid.length === 0) {
    throw new Error('OPERATION_FAILED: 추출할 유효한 페이지가 없습니다.')
  }

  const out = await PDFDocument.create()
  const pages = await out.copyPages(src, valid)
  pages.forEach((p) => out.addPage(p))
  return out.save()
}

/**
 * 빈 페이지를 atIndex 위치(해당 위치 앞)에 삽입한다.
 *
 * size 미지정 시:
 *  1) atIndex 인접 페이지(있으면 atIndex, 없으면 직전 페이지) 크기,
 *  2) 그래도 없으면 A4.
 *
 * @param bytes 원본 PDF 바이트
 * @param atIndex 삽입 위치 0-based (0=맨 앞, pageCount=맨 뒤)
 * @param size 명시적 페이지 크기(pt). 미지정 시 인접/A4 폴백
 * @returns 빈 페이지가 삽입된 PDF 바이트
 */
export async function insertBlankPage(
  bytes: Uint8Array,
  atIndex: number,
  size?: { width: number; height: number },
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: false })
  const pageCount = doc.getPageCount()
  const clampedIndex = Math.max(0, Math.min(atIndex, pageCount))

  let dims: { width: number; height: number }
  if (size && size.width > 0 && size.height > 0) {
    dims = size
  } else if (pageCount > 0) {
    // 인접 페이지 크기 사용: 삽입 위치에 페이지가 있으면 그 페이지,
    // 없으면(맨 뒤 삽입) 직전 페이지 크기를 따른다.
    const refIndex = clampedIndex < pageCount ? clampedIndex : clampedIndex - 1
    const ref = doc.getPage(refIndex)
    const refSize = ref.getSize()
    dims = { width: refSize.width, height: refSize.height }
  } else {
    dims = A4
  }

  // insertPage는 해당 인덱스 "앞"에 새 빈 페이지를 만든다.
  doc.insertPage(clampedIndex, [dims.width, dims.height])
  return doc.save()
}

/**
 * 다른 문서(source)의 지정 페이지들을 현재 문서(target)의
 * atIndex 위치(해당 위치 앞)에 삽입한다.
 *
 * @param targetBytes 삽입 대상 PDF 바이트
 * @param sourceBytes 페이지를 가져올 PDF 바이트
 * @param sourcePageIndices source에서 가져올 0-based 인덱스(순서 보존, 중복 제거)
 * @param atIndex target 내 삽입 위치 0-based
 * @returns 페이지가 삽입된 PDF 바이트
 */
export async function insertPagesFromDoc(
  targetBytes: Uint8Array,
  sourceBytes: Uint8Array,
  sourcePageIndices: number[],
  atIndex: number,
): Promise<Uint8Array> {
  const target = await PDFDocument.load(targetBytes, { ignoreEncryption: false })
  const source = await PDFDocument.load(sourceBytes, { ignoreEncryption: false })

  const targetCount = target.getPageCount()
  const sourceCount = source.getPageCount()
  const clampedIndex = Math.max(0, Math.min(atIndex, targetCount))

  // 순서 보존하며 중복 제거 + 범위 검증
  const seen = new Set<number>()
  const valid: number[] = []
  for (const i of sourcePageIndices) {
    if (i >= 0 && i < sourceCount && !seen.has(i)) {
      seen.add(i)
      valid.push(i)
    }
  }

  if (valid.length === 0) {
    throw new Error('OPERATION_FAILED: 삽입할 유효한 소스 페이지가 없습니다.')
  }

  const copied = await target.copyPages(source, valid)
  // copied[0]을 clampedIndex에, 이후 페이지는 순차로 그 뒤에 삽입해 순서 유지.
  copied.forEach((p, offset) => {
    target.insertPage(clampedIndex + offset, p)
  })

  return target.save()
}

/**
 * 모든 페이지에 대각선 반투명 텍스트 워터마크를 그린다 (P2-8).
 * 문서 ID는 호출 측(store)에서 유지한다.
 *
 * @param bytes 원본 PDF 바이트
 * @param text 워터마크 텍스트
 * @param opts opacity(0~1, 기본 0.15) / fontSize(미지정 시 페이지 폭 기반) / rotationDeg(기본 45)
 * @returns 워터마크가 적용된 PDF 바이트
 */
export async function applyWatermark(
  bytes: Uint8Array,
  text: string,
  opts?: { opacity?: number; fontSize?: number; rotationDeg?: number },
): Promise<Uint8Array> {
  const trimmed = text.trim()
  if (!trimmed) {
    throw new Error('OPERATION_FAILED: 워터마크 텍스트가 비어 있습니다.')
  }

  const doc = await PDFDocument.load(bytes, { ignoreEncryption: false })

  const opacity = clamp01(opts?.opacity ?? 0.15)
  const rotationDeg = opts?.rotationDeg ?? 45
  const rad = (rotationDeg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  // 표준 14 글꼴(Helvetica)은 WinAnsi(라틴 1) 글자만 그릴 수 있다.
  // 한글 등 그 밖의 글자가 있으면 캔버스에 글자를 그려 PNG 이미지로 넣는다.
  const useImage = !isWinAnsiSafe(trimmed)
  const font = useImage ? null : await doc.embedFont(StandardFonts.HelveticaBold)
  // 페이지 크기마다 글자 크기가 달라질 수 있어 크기별로 한 번만 임베드한다.
  const imageCache = new Map<number, { image: PDFImage; width: number; height: number }>()

  for (const page of doc.getPages()) {
    const { width, height } = page.getSize()
    // fontSize 미지정 시 페이지 폭 기준으로 산정(대각선에 적당히 큰 글자).
    const fontSize = opts?.fontSize ?? Math.max(24, Math.min(width, height) * 0.12)
    const cx = width / 2
    const cy = height / 2

    if (font) {
      const textWidth = font.widthOfTextAtSize(trimmed, fontSize)
      const textHeight = font.heightAtSize(fontSize)
      // drawText의 x,y는 텍스트 baseline 시작점. 텍스트 중심을 페이지 중심에
      // 맞추기 위해 회전 좌표계에서 (-w/2, -h/2) 만큼 평행이동.
      page.drawText(trimmed, {
        x: cx - (textWidth / 2) * cos + (textHeight / 2) * sin,
        y: cy - (textWidth / 2) * sin - (textHeight / 2) * cos,
        size: fontSize,
        font,
        color: rgb(0.5, 0.5, 0.5),
        opacity,
        rotate: degrees(rotationDeg),
      })
      continue
    }

    let img = imageCache.get(fontSize)
    if (!img) {
      const rendered = await renderTextPng(trimmed, fontSize)
      img = { image: await doc.embedPng(rendered.png), width: rendered.width, height: rendered.height }
      imageCache.set(fontSize, img)
    }
    // drawImage도 왼쪽 아래 모서리를 기준으로 회전하므로 같은 방식으로 중앙 정렬.
    page.drawImage(img.image, {
      x: cx - (img.width / 2) * cos + (img.height / 2) * sin,
      y: cy - (img.width / 2) * sin - (img.height / 2) * cos,
      width: img.width,
      height: img.height,
      opacity,
      rotate: degrees(rotationDeg),
    })
  }

  return doc.save()
}

/** Helvetica(WinAnsi)로 그릴 수 있는 글자만 있는지 (인쇄 가능한 라틴 1 범위). */
function isWinAnsiSafe(text: string): boolean {
  return /^[\x20-\x7E\xA0-\xFF]*$/.test(text)
}

/** PNG 해상도 배율 — 1pt당 픽셀 수. 인쇄에도 거칠지 않을 만큼. */
const WATERMARK_PX_PER_PT = 4
const MAX_CANVAS_PX = 8000

/**
 * 워터마크 글자를 캔버스에 회색 굵은 글씨로 그려 PNG 바이트로 돌려준다.
 * 반환하는 width/height는 PDF 좌표(pt) 기준 크기다.
 */
async function renderTextPng(
  text: string,
  fontSize: number,
): Promise<{ png: Uint8Array; width: number; height: number }> {
  if (typeof document === 'undefined') {
    throw new Error('OPERATION_FAILED: 이 환경에서는 한글 워터마크를 만들 수 없습니다.')
  }
  // 웹폰트(Pretendard)가 준비된 뒤에 그려야 글꼴이 바뀌지 않는다.
  try {
    await document.fonts?.ready
  } catch {
    /* 무시 — 시스템 글꼴로 그린다 */
  }
  const family =
    getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif'
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('OPERATION_FAILED: 워터마크 이미지를 만들 수 없습니다.')

  const font = (px: number) => `700 ${px}px ${family}`
  ctx.font = font(fontSize)
  const widthPt = Math.ceil(ctx.measureText(text).width) + 2
  const heightPt = Math.ceil(fontSize * 1.3)
  const scale = Math.min(WATERMARK_PX_PER_PT, MAX_CANVAS_PX / Math.max(widthPt, heightPt))

  canvas.width = Math.max(1, Math.round(widthPt * scale))
  canvas.height = Math.max(1, Math.round(heightPt * scale))
  ctx.scale(scale, scale)
  ctx.font = font(fontSize)
  ctx.fillStyle = 'rgb(128, 128, 128)'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 1, heightPt / 2)

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png'),
  )
  if (!blob) throw new Error('OPERATION_FAILED: 워터마크 이미지를 만들 수 없습니다.')
  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    width: widthPt,
    height: heightPt,
  }
}

/** 0~1 범위로 클램프 */
function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0.15
  return Math.max(0, Math.min(1, v))
}
