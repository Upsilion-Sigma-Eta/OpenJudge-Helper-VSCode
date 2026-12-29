export const bundles = {
  mingw: {
    name: 'WinLibs GCC 16.2.0 + GDB',
    bin: 'mingw64/bin',
    unpackedMiB: 924,
    url: 'https://github.com/brechtsanders/winlibs_mingw/releases/download/16.2.0posix-23.1.3-14.0.0-ucrt-r3/winlibs-x86_64-posix-seh-gcc-16.2.0-mingw-w64ucrt-14.0.0-r3.zip',
    digest: '3c69305081e4a647144339a936244fcf7d3d9e558319e1ad7be2cd2886d4b6a1',
    executables: ['gcc', 'g++', 'gdb'],
    extensions: ['ms-vscode.cpptools']
  },
  dotnet: {
    name: '.NET SDK 10.0.405',
    bin: '.',
    unpackedMiB: 775,
    url: 'https://builds.dotnet.microsoft.com/dotnet/Sdk/10.0.405/dotnet-sdk-10.0.405-win-x64.zip',
    digest: '0f6f74b00a3a610520f722ae54ef00fdd5039df797eae23f42ed705a0d7d156759ca4aedbf888f5039d60d75e9a547e330e03e3f73a567a06c519fb09237c282',
    executables: ['dotnet'],
    extensions: ['ms-dotnettools.csharp']
  },
  python: {
    name: 'CPython 3.13.17',
    bin: 'tools',
    unpackedMiB: 38,
    url: 'https://api.nuget.org/v3-flatcontainer/python/3.13.17/python.3.13.17.nupkg',
    digest: '0e667928bb4f19573c6cd88f65133b2e07b243a5c716f335b56aa66bb9ec6f82328256d22c3a29e23a0276ac5c6a6d786211feab524890ad1e56629196c6b29c',
    executables: ['python'],
    extensions: ['ms-python.debugpy']
  },
  jdk: {
    name: 'Temurin JDK 21.0.13.1+2',
    bin: 'jdk-21.0.13.1+2/bin',
    unpackedMiB: 329,
    url: 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_x64_windows_hotspot_21.0.13.1_2.zip',
    digest: 'bbebea1469996b276683c9299c227b294f85c847039c82633218186a4ad4fbf2',
    executables: ['javac', 'java'],
    extensions: ['redhat.java', 'vscjava.vscode-java-debug']
  }
} as const;

export type Bundle = keyof typeof bundles;
export const languages = {
  c: { label: 'C', bundle: 'mingw' },
  cpp: { label: 'C++', bundle: 'mingw' },
  csharp: { label: 'C#', bundle: 'dotnet' },
  python: { label: 'Python', bundle: 'python' },
  java: { label: 'Java', bundle: 'jdk' }
} as const;
export type Language = keyof typeof languages;
export const ids = Object.keys(languages) as Language[];
export const isLanguage = (value: unknown): value is Language =>
  typeof value === 'string' && Object.hasOwn(languages, value);
