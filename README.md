<div align="center">
  <img src="./icon.svg" alt="Yohaku" width="88" />
  <h1>Yohaku · 余白</h1>
  <p><em>A quiet space for looking.</em></p>
  <p>한 작품씩, 천천히 발견하는 나만의 작은 미술관.</p>
  <p><a href="https://yohaku-2964c.web.app/">앱 열기 · Live app</a> · <a href="https://github.com/smiilliin/yohaku/actions/workflows/collect-artworks.yml">Daily collection</a></p>
</div>

---

## Yohaku는

작품을 공부하거나 소비하는 대신, 조용히 감상하는 데 초점을 둔 명화 피드다. 한 번에 한 작품을 보여 주고, 조회수나 인기 순위 없이 좋아하는 그림과 작가를 중심으로 새로운 작품을 발견한다.

웹 앱(PWA)이므로 별도 앱 스토어 설치 없이 사용할 수 있다. iPhone에서는 Safari에서 사이트를 열고 공유 → 홈 화면에 추가하면 된다.

## 주요 기능

- **발견** — 세로 스냅 스크롤, 작품의 색을 활용한 어두운 배경, 부드러운 새로고침 애니메이션. 화면에 지나치게 길쭉한 그림을 추천하지 않도록 가로:세로 최대 2.2:1, 세로:가로 최대 4:1을 적용한다. 원본은 자르지 않으며 검색·작가·좋아요에서는 모두 감상할 수 있다.
- **연결 지연 대응** — 미리 확보한 작품을 먼저 표시하고, 피드 끝에서도 한 화면 크기의 조용한 로딩 페이지로 넘길 수 있다. 네트워크 요청과 이미지 로딩 오류를 자동 재시도하며, 오프라인일 때는 연결 복구를 기다린다.
- **PWA 자동 업데이트** — 새 버전을 백그라운드에서 확인하고 발견 새로고침 또는 초기 실행 시 안전하게 전환한다. 감상 도중 강제로 다시 로드하지 않으며 좋아요·팔로우·열람 기록을 삭제하지 않는다.
- **좋아요와 관심 작가** — 작품을 두 번 누르거나 하트로 좋아요, 작가 검색 및 팔로우.
- **작품 검색** — 관심 작가 탭에서 작가/작품을 선택하며, 제목·작가·분류·태그 키워드로 세 미술관의 수집 작품을 검색한다. 검색 버튼을 누르면 클리블랜드 미술관의 공개 API 결과도 합친다. 인상주의·후기인상주의 등 화풍와 시대 키워드도 지원한다. 화풍 검색은 미술관 자료를 기반으로 정리한 관련 작가와 소장처 메타데이터를 활용하며, 개별 작품의 공식 양식 판정은 아니다.
- **큰 화면 감상** — 검색·작가·좋아요 목록에서 작품을 누르면 발견과 같은 전체 화면으로 전환. 작품을 위아래로 넘기고 원래 목록 위치로 돌아갈 수 있다.
- **확대** — 핀치 줌과 이동, PC에서는 Ctrl/⌘+휠 또는 키보드 +/−/0.
- **개인화** — 좋아요·팔로우·덜 추천하기를 Google 계정과 동기화. 로그인하지 않아도 기기 내부 저장으로 감상 가능.
- **재발견 제어** — 실제로 감상한 작품을 기기별로 90일간 최대 30,000점 기록한다. 좋아요한 작품·덜 추천한 작품·최근 본 작품은 발견 피드에서 제외하며, 새 후보가 없으면 안내한다.
- **덜 추천하기** — 작은 버튼을 눌러 확인한 뒤 해당 작품을 발견에서 제외하고 비슷한 작품의 추천 점수를 낮춘다. 로그인하면 계정에 동기화되고, 게스트는 기기에 기록한다. 같은 버튼으로 취소할 수 있다.

## 추천 엔진

[SigLIP 2](https://huggingface.co/google/siglip2-base-patch16-224)의 이미지 인코더로 공개 작품의 768차원 정규화 벡터를 생성한다. 브라우저에서 좋아요 작품과 후보 작품의 코사인 유사도를 계산하며, 여러 취향을 반영하기 위해 상위 유사도(최대 3개)의 평균을 사용한다.

| 피드 구성 | 비중 | 목적 |
| --- | ---: | --- |
| 시각적 유사도 | 50% | 좋아하는 작품과 닮은 새로운 작품 |
| 관심 작가 | 20% | 팔로우한 작가 및 관련 취향 |
| 탐색 | 20% | 익숙한 취향 바깥의 작품 |
| 무작위 | 10% | 우연한 발견 |

최근 작품과 비슷한 이미지나 동일 작가가 연속 등장하는 경우에는 다양성 페널티를 적용한다. 충분한 임베딩이 없으면 탐색·무작위 후보를 사용하며, 생성하지 않은 벡터는 임의로 채우지 않는다.
덜 추천하기는 최대 100개(365일)까지 저장하며, 최근 20개 부정 예시의 최대 시각적 유사도와 메타데이터 유사도를 모든 추천 슬롯에 반영한다. 최신 후보를 먼저 불러오고, 아직 보지 않은 작품만을 추천하여 반복 노출을 억제한다.

## 시스템 구조

    Cleveland Museum / Art Institute of Chicago / The Met
                 |
                 v
    GitHub Actions (daily, 04:19 KST)
      1. Incremental artwork collection
      2. SigLIP 2 embedding inference
      3. Firestore artwork catalog
      4. Quantized, content-hashed catalog + vector-free search index
                 |
                 v
    Firebase Hosting / CDN ─── PWA browser
                                  |-- Local recommendation
                                  |-- Museum API search & images
                                  +-- Google Auth / private Firestore preferences

- 작품 전용 Firebase와 사용자 전용 Firebase 프로젝트를 분리한다. 임베딩 수집 배치에는 사용자 데이터 접근 권한을 주지 않는다.
- 임베딩은 signed int8로 양자화해 16개의 콘텐츠 해시 샤드로 내보낸다. 브라우저는 좋아요·관심 작가와 연관된 샤드 및 무작위 일부 샤드를 불러오고 재사용한다.
- 검색 인덱스는 공개 작품 메타데이터만 담은 별도 콘텐츠 해시 JSON이며, 첫 검색 시 한 번 불러와 벡터 데이터 없이 프론트엔드에서 검색한다.
- GitHub Actions는 키 파일 대신 Google Cloud Workload Identity Federation으로 인증하며, 수집 및 Hosting 배포에 필요한 권한만 가진다.
- 운영 환경은 Firebase Hosting에 배포되는 정적 PWA다. 별도 상시 실행 서버는 필요하지 않다.
- 미술관 API에는 브라우저 분당 호출 제한, 5분 캐시와 과부하 응답 백오프를 적용한다. 사용자 데이터는 UID별 Firestore Security Rules로 격리되며 App Check는 등록 후 정상 요청 지표를 모니터링한다. 공개 Hosting에 대한 서버측 IP별 제한을 의미하지는 않는다.

## 데이터와 라이선스

[Cleveland Museum of Art Open Access](https://www.clevelandart.org/open-access-api), [Art Institute of Chicago Open Access](https://www.artic.edu/open-access/open-access-images), [Met Open Access](https://www.metmuseum.org/about-the-met/policies-and-documents/open-access)에서 공개 회화와 일부 일본 목판화를 수집한다. 각 기관이 공개 도메인으로 표시하고 검증된 작품만 사용하며, 기관별 고유 ID로 중복 충돌을 방지한다. 작품 정보에서 원본 소장처 링크를 열 수 있다. 시카고 미술관의 일부 대표작은 검증한 CC0 도판을 제공한다. [The Basket of Apples image provenance](https://commons.wikimedia.org/wiki/File:Paul_C%C3%A9zanne_-_The_Basket_of_Apples_-_1926.252_-_Art_Institute_of_Chicago.jpg).

현재 전체 수집 작품 수는 [실시간 카탈로그](https://yohaku-2964c.web.app/catalog/manifest.json)의 count 필드에, 비율 기준을 통과한 발견 후보는 각 샤드의 discoverIds에 기록된다. 이미지 크기가 확인되지 않은 작품은 검색에는 남기되 발견 추천에서는 보류한다.

## 로컬 개발

Node.js 22+ 권장. 프로젝트 화면은 별도 npm 설치나 계정 없이 실행할 수 있다.

    node server.mjs

[http://127.0.0.1:4173](http://127.0.0.1:4173)을 연다. R 키로 발견 피드를 새로고침하고 화살표 키로 작품을 넘길 수 있다. Firebase 연결 없이도 초기 작품과 미술관 검색을 이용할 수 있다.

작품 데이터 수집과 임베딩은 Python 3.12 환경, [requirements-worker.txt](requirements-worker.txt), PyTorch CPU/CUDA 환경을 사용한다. 자세한 설정 및 연결 방법은 다음 문서를 참고한다.

- [Firebase 작품 카탈로그](FIREBASE_SETUP.md)
- [Google 로그인 및 사용자 데이터](ACCOUNT_SETUP.md)
- [Firebase Hosting 배포 및 자동화](HOSTING_SETUP.md)

## 테스트

    node --test test*.mjs
    python -B -m unittest test_firestore test_museums test_ratio

작품 공개 조건 및 중복 제거, 임베딩 순위와 양자화, 제스처, 한국어 키워드 검색, 목록 복귀, 열람 기록 만료 및 요청 제한을 검증한다. 서비스 계정 JSON, 로컬 Web SDK 설정, 생성된 임베딩 파일 및 Hosting 출력은 Git에 포함하지 않는다.

---

*余白（よはく） — 채우지 않아도 충분한 공간.*

### Discovery reserve

A compact, content-addressed CC0 metadata reserve (2,963 eligible Cleveland paintings and Japanese woodblock prints) is served directly from Hosting when the personalized candidate pool runs low. The Discovery feed keeps a rolling target of 24 unseen candidate records beyond its rendered pages, refilling static metadata and embeddings independently. Ready records can be rendered while either network request is pending; live museum list requests are a last resort when neither static source can replenish the buffer. It contains no images, embeddings or account data; the app retains the existing viewed-history, aspect-ratio and negative-preference policies. Source: [Cleveland Museum of Art Open Access dataset](https://github.com/ClevelandMuseumArt/openaccess). Rebuild from an official JSON snapshot using `python build_reserve.py data.json reserve` in a fresh output directory; the exporter verifies the manifest and shard integrity.
