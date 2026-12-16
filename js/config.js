// 배포 설정. Apps Script 웹앱을 배포한 뒤 그 주소를 API_URL에 넣는다.
// API_URL이 비어 있으면 AI 없이 칸별 숫자를 직접 넣는 방식(2단계)으로 동작한다.
// 주의: 이 파일은 GitHub Pages에 공개되므로 Gemini API 키를 절대 넣지 않는다.
export const CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbzqqZ4-rCzHHX2gf8HV1qHRAG3Om8dofpEZ04UvmwhB_SkuYR0w1NUIAlOzr2SVdi6a/exec',
  // Apps Script 스크립트 속성 APP_TOKEN과 같은 값 (공개되는 값이라 비밀번호가 아니라 간단한 잠금 정도)
  APP_TOKEN: '',
  // AI 응답을 기다리는 최대 시간
  TIMEOUT_MS: 25000,
  // 달력 도장 그림. 부캉이 캐릭터 그림(png/svg)을 img 폴더에 넣고 경로를 바꾼다
  STAMP_IMG: 'img/stamp.svg',
  STAMP_PERFECT_IMG: 'img/stamp-perfect.svg',
  // 배지 그림 (부캉이 캐릭터로 바꿀 자리)
  BADGE_IMG: 'img/badge.svg',
};
