/**
 * pdfjs-dist Worker 설정
 *
 * PDF.js 워커를 외부 CDN이 아니라 이 앱 번들에서 내려받는다.
 * (학교·기관망에서 CDN이 막히면 어떤 PDF도 열 수 없었다.)
 * `new URL(..., import.meta.url)`은 번들러가 워커 파일을 정적 자산으로 내보내고
 * 그 주소로 바꿔 준다.
 *
 * 이 모듈을 사용하는 모든 파일은 부수효과(side-effect) 임포트로
 * `import './worker-config'`를 호출해야 한다.
 */

import * as pdfjsLib from 'pdfjs-dist'

// 클라이언트 환경에서만 worker 설정 (SSR 안전성)
if (typeof window !== 'undefined') {
  // 한 번만 설정되도록 가드
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString()
  }
}

export { pdfjsLib }
