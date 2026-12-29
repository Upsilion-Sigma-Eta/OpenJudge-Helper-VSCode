# Portable 언어 환경

[설계 개요](README.md) · [사이드바](Sidebar.md) · [예제 실행 설계](Execution.md)

## 결정과 범위

OpenJudge 0.3.0은 로컬 **Windows x64**에서 언어별로 압축 배포본을 내려받아 VS Code의 [확장 전용 저장소](https://code.visualstudio.com/api/references/vscode-api#ExtensionContext)에 풀어 쓴다. 관리자 권한, 시스템 설치 프로그램, 레지스트리 편집, 사용자 PATH 변경이 필요 없다. 설치 후 다른 문제나 풀이 폴더에서도 같은 저장소의 도구를 재사용한다.

여기서 Portable은 컴파일러, SDK, 인터프리터, GDB를 OpenJudge가 전용 폴더에서 관리하고 제거할 수 있다는 의미다. 다른 PC로 폴더를 복사해 설정까지 옮기는 기능은 포함하지 않는다. VS Code 디버거 확장과 그 의존성은 현재 프로필에 설치되며 각 확장에서 자체 캐시나 보조 런타임을 만들 수 있다. **도구만 설치**는 디버거 확장 설치를 건너뛴다.

## 첫 구성과 사용

1. 사용자가 활동 표시줄에서 **OpenJudge**를 열면 **Portable 언어 환경** 보기에 다섯 언어가 표시된다. 보기만 열어서는 다운로드나 실행을 시작하지 않는다.
2. 언어를 클릭하면 버전, 설치 위치, 배포처, 필요한 디버거 확장을 표시한다. 처음 설치할 때는 예상 설치 용량도 표시한다. 이미 준비된 C 또는 C++의 공용 환경은 다른 언어에서 연결만 하면 된다.
3. **디버거와 함께 구성**으로 도구와 디버거를 준비한다. **도구만 설치**도 가능하다. 기존 디버거를 사용할 수 있으면 **구성 시작**만 표시한다. 확인창을 닫으면 변경하지 않는다.
4. 저장된 풀이 파일을 열고 사이드바 상단의 빌드, 실행, 디버그 아이콘을 누른다. 명령 팔레트의 `OpenJudge` 명령도 같은 동작을 한다. 실행에 필요한 도구가 없으면 해당 언어의 구성 화면을 연다. 구성 완료 후 사용자가 다시 실행한다.
5. 설치된 언어를 다시 누르면 **설치 위치 열기**, **검사 및 복구**, **환경 제거**를 선택할 수 있다. 도구나 디버거가 빠져 있다면 필요한 구성 절차를 바로 표시한다. 휴지통은 디버거 연결 상태와 관계없이 환경 제거에 사용한다.

### 제공하는 도구

| 언어 | 고정한 배포본 | 설치 후 약 | 디버그 어댑터와 VS Code 확장 |
| --- | --- | ---: | --- |
| C, C++ | [WinLibs GCC 16.2.0 및 GDB](https://winlibs.com/) | 924 MiB | `cppdbg` · `ms-vscode.cpptools` |
| C# | [.NET SDK 10.0.405 ZIP](https://learn.microsoft.com/en-us/dotnet/core/install/windows#manual-install) | 775 MiB | `coreclr` · `ms-dotnettools.csharp` |
| Python | [CPython 3.13.17 NuGet 패키지](https://docs.python.org/3/using/windows.html#the-nuget-org-packages) | 38 MiB | `debugpy` · `ms-python.debugpy` |
| Java | [Temurin JDK 21.0.13.1+2 ZIP](https://adoptium.net/installation/archives/) | 329 MiB | `java` · `redhat.java`, `vscjava.vscode-java-debug` |

합계 약 2 GiB다. 다운로드 임시 파일, 복구 시 교체할 기존 도구와 디버거 확장 용량은 별도다. OpenJudge VSIX에는 이 도구들을 포함하지 않는다. 배포 URL, SHA-256 또는 SHA-512, 실행 파일의 위치는 [도구 목록](../src/catalog.ts)에 함께 고정한다. 버전 변경 시 배포처 확인, 해시 갱신과 설치·제거 검증이 필요하다. 언어별 최신 버전을 자동 추적하지 않는다.

## 저장과 복구

```text
globalStorageUri/
├─ portable-win-x64/
│  ├─ mingw/    (.openjudge.json, mingw64/…)
│  ├─ dotnet/   (.openjudge.json, dotnet.exe, sdk/…)
│  ├─ python/   (.openjudge.json, tools/…)
│  ├─ jdk/      (.openjudge.json, jdk-…/…)
│  ├─ <도구>.lock
│  └─ .build-…/, .install-…/, .remove-…/
└─ problems/    (문제 저장소 설계)
```

- [다운로드](../src/download.ts)는 목록에 있는 HTTPS 주소와 허용된 리디렉션만 사용한다. 배포본 한 개의 상한은 600 MiB, 수신 시간은 15분이다. 받은 바이트의 해시를 확인한 뒤 Windows 기본 `System32/tar.exe`로 임시 폴더에 압축을 푼다.
- [환경 저장소](../src/store.ts)는 설치, 실행, 제거 중 같은 도구를 다른 창에서 바꾸지 못하도록 잠근다. 각 실행 파일의 버전 명령이 성공하고 결과를 반환하는지 검사한다. 기존 환경을 교체할 때 새 폴더로 전환하지 못하면 기존 폴더 복구를 시도한다.
- 설치 기록에는 소유자, 도구 ID, 배포본 해시, 연결된 언어, 새로 설치 후 확인된 디버거 ID가 들어간다. 상태 표시에는 설치 기록과 실행 파일 유무를 사용한다. **검사 및 복구**는 버전 명령까지 다시 실행한다. 설치 후 모든 파일의 무결성을 다시 계산하는 기능은 없다.
- 다운로드 취소나 해시 불일치 시 임시 파일을 정리한다. 도구가 이미 준비된 뒤 디버거 설치를 취소하거나 연결이 실패하면 도구는 유지한다. 이때 **디버거 연결 필요**에서 다시 시도할 수 있다. VS Code가 이미 시작한 확장 설치에는 자체 확인 절차가 적용된다.
- VS Code가 강제로 종료되면 임시 폴더가 남을 수 있다. 알 수 없는 폴더나 손상된 설치 기록은 자동 삭제하지 않는다.

## 빌드와 디버그

[실행기](../src/program.ts)는 편집기의 언어 ID를 사용한다. 변경한 문서는 저장하고 실행별 임시 폴더에서 작업한다. [도구 경로와 환경 변수](../src/tools.ts)는 OpenJudge가 만드는 자식 프로세스에 전달한다. 프로젝트의 `.vscode/settings.json`, `launch.json`, `tasks.json` 및 기존 F5 구성을 바꾸지 않는다.

| 언어 | 빌드와 연결 방식 |
| --- | --- |
| C, C++ | GCC C17 또는 G++ C++17에 `-g -O0`를 전달한다. 공백이 있는 WinLibs 경로에서 링커가 파일명을 나누는 문제는 임시 GCC 사양 파일로 처리한다. [C++ 디버거](https://code.visualstudio.com/docs/cpp/launch-json-reference)에 실행 파일과 GDB 절대 경로를 준다. |
| C# | 단일 소스를 임시 `net10.0` 콘솔 프로젝트에 복사하고 외부 패키지 원본 없이 Debug로 빌드한다. 전용 `dotnet.exe`로 DLL을 실행하며 `sourceFileMap`으로 원본 디렉터리를 연결한다. |
| Python | 전용 Python으로 구문을 확인하고 UTF-8로 실행한다. [Python 디버거](https://code.visualstudio.com/docs/python/debugging)의 대상 인터프리터와 보조 프로세스에도 같은 실행 파일을 지정한다. |
| Java | 일반적인 클래스 선언과 패키지명을 읽고 임시 사본을 클래스명에 맞게 저장한다. `javac -encoding UTF-8 -g -proc:none`으로 컴파일하고 [Java 디버거](https://github.com/microsoft/vscode-java-debug)에 전용 `javaExec`, 클래스 경로와 소스 경로를 지정한다. 복잡한 클래스 구조와 원본 파일명이 다른 경우 중단점 매핑에 제약이 있어 `Main.java`를 권장한다. |

- **현재 파일 빌드**는 컴파일 또는 구문 검사 결과를 보여 준다. **현재 파일 실행**은 [VS Code 프로세스 작업](https://code.visualstudio.com/api/references/vscode-api#ProcessExecution)을 사용하며 터미널에서 표준 입력을 받는다. 폴더 내 파일의 작업 디렉터리는 원본 파일 위치다. 작업 폴더가 없는 창은 터미널 작업에 사용자 홈을 사용한다.
- **현재 파일 디버그**는 [디버그 세션 API](https://code.visualstudio.com/api/references/vscode-api#debug.startDebugging)에 임시 구성을 전달한다. 작업 디렉터리는 원본 파일 위치다. 작업이나 디버그 세션이 끝나면 빌드 폴더를 정리한다.
- 이 환경은 단일 파일 풀이에 맞췄다. 프로젝트 의존성 설치, 시스템 터미널의 언어 전환, 편집기 전체의 자동 완성 설정은 다루지 않는다. 현재 터미널 실행에는 예제별 시간·출력 제한을 적용하지 않는다.
- [작업 영역 신뢰](https://code.visualstudio.com/api/extension-guides/workspace-trust)를 확인한다. 제한 모드, 원격 창과 지원하지 않는 플랫폼에서는 설치, 제거 및 실행을 차단한다. 프로그램은 사용자 권한으로 동작하며 파일과 네트워크 접근이 가능한 점에 유의한다.

## 제거 원칙

| 사용자 선택 | 제거 대상 | 유지 대상 |
| --- | --- | --- |
| C 또는 C++ 중 하나를 제거하고 다른 언어가 남음 | 선택한 언어의 연결 기록 | GCC, G++, GDB와 디버거 확장 |
| 마지막 사용 언어에서 **환경만 제거** | 해당 묶음의 전용 폴더와 설치 기록 | VS Code 디버거 확장 |
| **표시된 확장도 제거** | 해당 환경과 확인창에서 지정한 디버거 | 기존에 사용 가능했던 디버거와 별도 의존 확장 |
| 문제 관리의 **전체 비우기** | 사용자가 확정한 문제 및 예제 | 모든 언어 환경과 풀이 파일 |

디버거 추가와 제거에는 [VS Code 내장 확장 관리 명령](https://code.visualstudio.com/api/references/commands)을 사용한다. 디버거는 다른 프로젝트에서도 쓸 수 있으므로 함께 제거하려면 사용자가 목록을 확인하고 선택해야 한다. VS Code가 의존성이나 확장 팩으로 추가한 항목은 일괄 제거하지 않는다. 초기 설치 상태를 확실히 구분하기 어려운 비활성 확장이나 재설치된 확장은 목록을 확인하고 보존하려면 **환경만 제거**를 선택한다.

환경을 제거해도 사용자 풀이, 문제 저장소, 시스템의 개발 도구는 지우지 않는다. OpenJudge 자체를 지우기 전에 필요한 언어 제거를 먼저 수행한다.

## 검증 절차

Windows x64, Node.js, VS Code의 `code.cmd`가 있는 환경에서 실행한다. VS Code 테스트는 프로젝트의 `.vscode-test/vs-host` 아래 독립된 데이터 및 확장 폴더를 사용한다. 테스트용 디스크 공간을 확보하고 명령은 순차 실행한다.

```powershell
npm ci
npm test
npm run test:portable
npm run package
.\test\host.ps1 -Prepare
.\test\host.ps1 -DebugExamples
.\test\host.ps1 -UI
.\test\host.ps1 -WithFolder
.\test\host.ps1 -Restricted
.\test\host.ps1 -Download
.\test\host.ps1 -Packaged
.\test\host.ps1 -Packaged -UI
```

- 단위 테스트는 예제 가져오기, 삭제 이력, 도구 공유, 제거 범위, 취소, 다운로드 거부, 복구, 잠금 등을 다룬다. `test:portable`은 실제 네 배포본을 한글과 공백이 있는 경로에 설치한 뒤 다섯 언어로 두 입력의 결과를 검증하고 GDB 중단점과 공유 도구 제거를 확인한다.
- `-DebugExamples`는 준비된 테스트 프로필에서 다섯 언어의 실제 디버거를 구동한다. 두 세션 각각의 입력값과 중단점, 첫 세션 중지 시 두 번째 예제 취소, 원본 파일 보존을 검사한다.
- `-UI`는 가져오기, 실행, 삭제와 되돌리기, Python 선택·전체 디버그와 중지를 확인한다. 환경 변수 `OPENJUDGE_LIVE_BOJ=yes`를 지정하면 백준 1330번의 실제 공개 페이지 조회를 추가한다. 이 옵션은 `-Packaged -UI`에도 적용된다.
- `-Prepare`는 개발용 프로필에 도구와 디버거를 준비하고 빈 창에서 테스트한다. 재검증은 인수 없이 실행한다. `-WithFolder`는 테스트용 창에서만 신뢰 프롬프트를 끄고 전용 폴더를 연다. 두 모드 모두 다섯 언어의 실제 작업 종료 코드, 디버거 경로와 중단점 이벤트를 확인한다. `-Restricted`는 신뢰가 없는 폴더에서 실행 차단을 확인한다.
- `-Download`는 확장 호스트 안에서 Python과 JDK의 다운로드부터 제거까지 검증한다. `-Packaged`는 별도 프로필에 VSIX를 설치하고 설치본의 저장소 모듈과 VS Code 명령으로 Python과 디버거를 설치한다. 실제 실행과 중단점 확인 후 도구와 디버거를 제거한다. 사이드바 클릭과 확인창 응답은 자동화하지 않는다.
- `-Packaged -UI`는 VSIX 설치본을 사용해 전용 테스트 창의 상태 표시줄, 사이드바, 예제 편집과 실행, 첫 차이 표시, 시간 및 출력 초과, 오류 복구와 문제 삭제를 조작한다. 이 테스트의 대상은 전용 프로필이다. 언어 환경 설치 확인창과 제거 확인창은 수동 검증 범위다.
