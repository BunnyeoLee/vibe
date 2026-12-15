# 바이브 코딩 실전 과정 — 연수 학습 웹앱

교사 직무연수 「바이브 코딩 실전 과정」(1~3차시)을 단계별로 따라 하며 직접 입력하고 실습하는 웹앱입니다.
연수생은 **Claude 가입 없이** 인터넷 주소만 열고, 웹앱에서 회원가입해 바로 연수를 시작합니다.

## 구성

| 맡은 일 | 사용하는 서비스 |
|---|---|
| 웹페이지 주소 | GitHub Pages (이 저장소) |
| 회원가입·학습 기록·과제 파일 저장 | Supabase |
| AI 코치·AI 생성 미리보기 | Claude API (Supabase 서버 함수가 대신 호출, 키는 웹에 노출되지 않음) |

## 파일

| 파일 | 내용 |
|---|---|
| `index.html` | 웹앱 본체 (회원가입·로그인, 차시 학습, 형성평가, AI 코치, 과제 제출, 대시보드, 관리자 화면) |
| `content.js` | 학습 내용 (1~3차시 34단계, 형성평가, 심화 프로젝트 24개, 이수 기준) |
| `supabase/setup.sql` | Supabase 표·보안 규칙·파일 저장소 설정 (SQL Editor에서 한 번 실행) |
| `supabase/functions/ai/index.ts` | AI 중계 서버 함수 (Supabase Edge Function, 이름 `ai`) |

## 처음 설정 순서

1. **SQL 실행**: Supabase → SQL Editor → `supabase/setup.sql` 내용 붙여넣기 → Run
2. **메일 확인 끄기**: Authentication → Sign In / Providers → Email → **Confirm email 끄기** → Save
3. **관리자 계정 만들기**: Authentication → Users → Add user → Create new user
   - Email: `admin@users.vibe-lms.app` / Password: 관리자 비밀번호 / **Auto Confirm User 체크**
   - 웹앱에서는 아이디 `admin` 과 이 비밀번호로 로그인합니다.
4. **AI 서버 함수 배포**: Edge Functions → Deploy a new function → Via Editor → 이름 `ai` → `supabase/functions/ai/index.ts` 내용 붙여넣기 → Deploy
5. **AI 키 등록**: Edge Functions → Secrets → `GEMINI_API_KEY` (aistudio.google.com, 무료) 또는 `ANTHROPIC_API_KEY`. 키가 없으면 AI 버튼이 "Claude에서 열기"로 연수생 본인 계정에서 실습하게 안내합니다.
6. **웹 주소 만들기**: GitHub 저장소 Settings → Pages → Branch `main` / `/ (root)` → Save
   - 잠시 뒤 `https://bunnyeolee.github.io/vibe/` 에서 열립니다.
7. (권장) Authentication → Rate Limits 에서 가입·로그인 횟수 제한을 넉넉히 올리기 (한 교실에서 동시에 가입할 때 막히지 않도록)

## 선택 설정 (Edge Functions → Secrets)

- `AI_DAILY_LIMIT`: 연수생 1인 하루 AI 사용 횟수 (기본 40)
- `MODEL_FAST`, `MODEL_SMART`: 사용할 Claude 모델 이름

## 이수 기준 (`content.js` 맨 아래 `criteria`에서 변경)

전체 단계 80% 이상 · 차시별 형성평가 60점 이상 · 누적 학습시간 150분 이상 · 과제 1건 이상

## 보안

- 연수생은 자기 기록만 보고 쓸 수 있고, 관리자 계정만 전체를 봅니다 (Supabase 보안 규칙).
- 과제 파일은 비공개 저장소에 보관되어 본인과 관리자만 열 수 있습니다.
- `index.html` 의 Supabase 주소와 publishable 키는 공개용 값이라 노출되어도 안전합니다.
- **Secret 키, service_role 키, 데이터베이스 비밀번호, Claude API 키는 절대 이 저장소에 넣지 마세요.**
