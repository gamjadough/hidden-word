# 암어 (HIDDEN WORD)

Windows PC에서 한국어 숨은 단어를 선정하고 힌트 유사도를 계산하는 오프라인 웹앱입니다.

## GitHub Pages 웹 버전

[온라인에서 바로 플레이](https://gamjadough.github.io/hidden-word/)

이 웹 버전은 Node.js 서버 없이 브라우저의 Web Worker에서 모든 유사도를 계산합니다. 처음 실행할 때 압축된 모델 약 88MB를 내려받아 준비하며, 브라우저 저장 공간이 허용되는 경우 이후 오프라인으로도 이용할 수 있습니다. 진행 기록은 해당 브라우저의 로컬 저장소에 저장됩니다. 외부 AI API 호출 및 참가자 정보 수집은 없습니다. 교육용 비공식 팬 프로젝트로 방송 및 제작사와 관련이 없습니다.

## 실행 방법

1. Windows에 [Node.js](https://nodejs.org/) 22 이상이 필요합니다. 제작 환경에서는 Node.js 24를 사용했습니다.
2. 저장소를 내려받아 `실행.bat`을 더블 클릭합니다. 최초 실행 시 압축 모델을 해제한 뒤 기본 브라우저에서 화면이 열립니다. 열리지 않으면 콘솔에 표시된 URL을 복사합니다.
3. 정답 후보 5개 중 하나를 고르거나 정답을 직접 입력합니다. 재추첨도 가능합니다.
4. 힌트 단어와 계산된 유사도를 확인합니다. 다음 단어 선택으로 새로운 문제를 진행합니다.

서버는 포트 4317을 사용하고 `127.0.0.1`에서만 접속할 수 있습니다. 명령줄에서 `node server.mjs --open`으로 실행할 수 있으며 Ctrl+C로 종료합니다. 게임 상태는 `data/game.json`에 자동 저장됩니다.

## 힌트 규칙

- 한 차수의 힌트 제시 제한 시간은 15분이며 최대 10개의 한글 명사형 힌트를 제시합니다.
- 어느 힌트든 유사도가 95% 이상이면 즉시 힌트 제시를 종료하고 정답 유추에 들어갑니다.
- 제한 시간 또는 10개에 도달해도 95% 힌트가 없으면 모델이 미사용 명사 후보 중 가장 높은 점수의 힌트를 자동 공개합니다. 자동 후보는 게임용 명사, 벡터의 가까운 명사와 우리말샘 관련 명사로 구성합니다.
- 유추 단계는 5분입니다. 참가자들이 대면으로 답안을 동시에 공개하고, 진행자가 정답자 유무를 입력합니다. 단어를 직접 입력해 정답 판정할 수도 있습니다.
- 정답자가 있으면 현재 문제를 종료합니다. 정답자가 없으면 다음 차수로 넘어가며, 3차까지 진행할 수 있습니다. 이전 차수의 힌트가 기록에 남습니다.
- 미등록 단어, 숨은 단어 자체 및 중복 힌트는 횟수를 소비하지 않습니다.
- 다른 문제를 선택할 때 이미 사용한 정답은 후보에서 제외됩니다. 사용 기록 초기화 버튼으로 이 기록을 지울 수 있습니다.

공개된 방송 규칙을 대면 진행용 단일 화면으로 적용했습니다. 참가자 등록, 피스 및 승점 관리는 대면 진행자가 담당합니다. [넷플릭스 공식 영상](https://www.youtube.com/watch?v=AsKCfMrpMiU) · [방송 게임 규칙 정리](https://namu.moe/w/%EB%8D%B0%EB%B8%94%EC%8A%A4%20%ED%94%8C%EB%9E%9C%3A%20%EB%8D%B0%EB%93%9C%20%EC%96%B4%EA%B2%8C%EC%9D%B8/5%EC%9D%BC%EC%B0%A8)

## 최초 모델 준비

배포본에는 fastText 벡터 약 73MB와 우리말샘 가공 사전 약 74MB가 들어 있습니다. 별도 AI API, Python, npm 패키지, 인터넷 연결 없이 게임을 실행할 수 있습니다.

모델을 새로 준비하려면 인터넷 연결 상태에서 `모델준비.bat`을 실행합니다. fastText 공식 한국어 텍스트 모델 `cc.ko.300.vec.gz`를 스트리밍하여 한글 단일 어휘 60,000개를 추출합니다. 원본 파일이 있다면 `node prepare-model.mjs C:\경로\cc.ko.300.vec.gz`로 준비할 수 있습니다.

어휘 관계 사전을 다시 만들려면 Python 3와 [국립국어원 공개 XML 사본 ZIP](https://codeload.github.com/spellcheck-ko/korean-dict-nikl/zip/refs/heads/master)이 필요합니다. ZIP을 내려받아 `python prepare-lexicon.py C:\경로\korean-dict-nikl-master.zip`과 `python prepare-nouns.py C:\경로\korean-dict-nikl-master.zip`을 실행합니다. `data/lexicon.json`과 `data/noun-index.json.gz`가 생성된 뒤 서버를 다시 시작하세요. 게임에 Python이나 원본 ZIP이 필요하지 않습니다.

## 유사도 계산 방식

fastText 한국어 300차원 단어 벡터를 L2 정규화하여 float32로 저장합니다. 비교할 두 단어 각각에 대해 고정 어휘 60,000개 전체의 코사인 유사도 순위를 구하고 양방향 순위의 기하평균을 로그 척도에 보정해 문맥적 유사도로 사용합니다.

국립국어원 우리말샘의 326,859개 표제어, 458,540개 뜻과 582,598개 어휘 관계 기록을 더해 다음 요소도 반영합니다.

- 실제 뜻풀이의 의미별 핵심 단어와 해당 벡터를 비교합니다. 다의어의 각 뜻을 개별적으로 살피며 흔한 정의 표현의 영향은 낮춥니다.
- 비슷한말, 반대말, 본말, 준말 관계를 직접 확인합니다. 반대말도 의미 축을 공유하므로 높은 연관성을 가질 수 있습니다.
- 상위어·하위어를 뜻 번호 기준으로 확인하고 최대 3단계 상위어 경로 및 공통 상위어도 검토합니다. 공통 분류 자체에 의한 점수는 최대 94.8%입니다.
- 단어 벡터에 없고 우리말샘에 존재하는 어휘는 뜻풀이에 포함된 단어 벡터를 이용해 문맥 점수를 추정할 수 있습니다. 실제 어휘 관계도 적용합니다.

곡선은 공개된 방송 연습 라운드의 유사도 사례를 참고했습니다. 점수는 단어별로 지정한 수치 대신 실제 어휘 관계와 벡터에서 계산하며, 동일 데이터에서 항상 대칭적이고 일정합니다. 같은 단어는 100%, 다른 단어는 최대 99.9%입니다. 기존 상태의 현재 힌트는 새 방식으로 다시 계산됩니다.

방송 모델은 문맥적 공생 외에 의미적 거리와 관계 구조도 반영합니다. 로컬 fastText 모델은 그 차이를 완전히 재현할 수 없으며 특히 다의어 및 드문 단어의 유사도는 다를 수 있습니다. [방송 연습 및 본 게임 유사도 기록](https://namu.moe/w/%EB%8D%B0%EB%B8%94%EC%8A%A4%20%ED%94%8C%EB%9E%9C%3A%20%EB%8D%B0%EB%93%9C%20%EC%96%B4%EA%B2%8C%EC%9D%B8/5%EC%9D%BC%EC%B0%A8)

방송에 나온 예시와 실제 계산 결과입니다.

| 정답·힌트 | 방송 | 우리말샘 관계 반영 후 |
|---|---:|---:|
| 도로·길 | 99.5% | 99.7% |
| 수도·도시 | 96.5% | 95.4% |
| 우비·우산 | 96.5% | 97.3% |
| 손님·고객 | 99.8% | 96.8% |
| 나무·소나무 | 96.5% | 96.5% |

## 데이터 출처 및 라이선스

- [fastText Word vectors for 157 languages](https://fasttext.cc/docs/en/crawl-vectors.html) 한국어 Common Crawl 및 Wikipedia 300차원 모델.
- [공식 한국어 벡터](https://dl.fbaipublicfiles.com/fasttext/vectors-crawl/cc.ko.300.vec.gz).
- [Creative Commons Attribution-ShareAlike 3.0 Unported](https://creativecommons.org/licenses/by-sa/3.0/). 가공 벡터 `data/model.json`과 `data/vectors.bin`도 동일 라이선스입니다. 가공 내용은 한글 어휘 추출, L2 정규화 및 float32 저장입니다.
- Grave, E., Bojanowski, P., Gupta, P., Joulin, A. 및 Mikolov, T. (2018). [Learning Word Vectors for 157 Languages](https://arxiv.org/abs/1802.06893). LREC 2018.
- 국립국어원 [우리말샘](https://opendict.korean.go.kr/) 2026-06-02 내려받기 XML을 [spellcheck-ko/korean-dict-nikl](https://github.com/spellcheck-ko/korean-dict-nikl) 공개 저장소에서 입수했습니다. 가공한 `data/lexicon.json.gz`와 `data/noun-index.json.gz`은 [CC BY-SA 2.0 KR](https://creativecommons.org/licenses/by-sa/2.0/kr/)로 제공됩니다. 일반어의 뜻풀이에서 단어 및 뜻 번호와 명사형 여부를 추출하고 어휘 관계를 정규화했습니다. 예문 및 미디어는 포함하지 않았습니다.
- `data/nouns.txt`는 게임용으로 작성한 일상 명사 목록입니다.

## 테스트

`node test.mjs`로 모델 및 새 규칙을 검증합니다. 후보 선정, 중복 방지, 미등록 단어, 10개 제한, 15분 힌트 시간, 자동 힌트, 95% 종료, 5분 정답 추리, 최대 3차 전환 및 진행 상태 복구를 확인합니다.
