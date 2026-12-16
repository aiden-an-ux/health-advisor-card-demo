# 맞춤건강종합보험 대화형 설계 · 카드형 데모

유저테스트용 정적 데모입니다. 서버·빌드 없이 파일만으로 동작합니다.

- 설계 페이지: `index.html` → 생년월일·성별 입력 → 결과 페이지: `result.html`
- 문구·분기·선택지: `data/card-scenario.json`
- 결과 보장 구성·금액·가상 요율·예산 규칙: `data/card-result.json`

## 주의
- 화면의 **모든 보험료·보장 금액은 실제가 아닌 가상 값**입니다. 테스터에게 반드시 안내하세요.
- 입력한 생년월일·성별은 브라우저 `sessionStorage`에만 저장되며 서버로 전송되지 않습니다.
- 검색 노출을 막기 위해 `noindex`와 `robots.txt`를 넣었습니다. (접근 제한은 아닙니다)

## 로컬 실행
```bash
python3 -m http.server 8000
# http://localhost:8000/ 접속 (index.html을 file:// 로 열면 JSON을 읽지 못합니다)
```

## 배포 (GitHub Pages)
저장소 Settings → Pages → Source: `Deploy from a branch`, Branch: `main` / `/ (root)` → Save.
1~2분 뒤 `https://<계정>.github.io/<저장소>/` 로 접속됩니다.
