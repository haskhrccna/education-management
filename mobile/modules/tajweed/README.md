# tajweed (local Expo module)

On-device Quranic recitation recognition through Quran Lab's TajweedFormer SDKs:
[iOS 4.1.1](https://github.com/Quran-Lab/tajweedformer-apple) (Swift package) and
[Android 4.1.2](https://github.com/Quran-Lab/tajweedformer-android) (`ai.quranlab:tajweedformer`).

It reports **what the model heard**: tokens with timing and confidence, grouped into words, live every 320 ms. It
does **not** score. Scoring is our own judge, built on `referenceWords(surah, ayah)` and `calibrationJson()`.

## Setup

1. Get keys at <https://sdk.quranlab.ai>: an iOS key for `com.quranreview.app`, an Android key for
   `com.quranreview.app` (add the Play app-signing and upload certificates' SHA-256 on the key's page), and a
   **development** key for the iOS Simulator.
2. Set them as EAS environment variables (not in git): `QURANLAB_IOS_KEY`, `QURANLAB_ANDROID_KEY`. The config plugin
   writes them into the build at prebuild time. Without them, pass `prepare({ key })` from JS.
3. Enable **App Attest** on the App ID (`com.quranreview.app`) in the Apple Developer portal; the plugin adds the
   entitlement. EAS can sync it when it manages credentials.
4. Build a dev client: `npx expo prebuild --clean` then `npx expo run:ios` / `run:android`, or `eas build
--profile development`. Expo Go cannot load it.

Requirements: iOS 15.1+ on arm64 (devices, Apple-silicon Simulator; Xcode 16+); Android 8.0+ (the plugin raises
`minSdkVersion` to 26). The first `prepare()` downloads ~55 MB (68 MB on disk); iOS 18+ attested installs fetch
~76 MB more for the Neural Engine in the background.

## Use

```tsx
import { useRecitationTake } from '@/modules/tajweed/src';

const take = useRecitationTake({ endOnSilenceMs: 1500 });
if (!take.available) return null; // web, Expo Go, unsupported device
<Button title="Recite" onPress={take.start} disabled={take.status !== 'ready'} />
<Button title="Stop" onPress={take.stop} />
<Text>{take.heard?.text}</Text>
```

Lower level: `prepare`, `prefetch`, `startTake`, `finishTake`, `cancelTake`, `addChunkListener`,
`addTakeEventListener`, `fetchReference`, `referenceWords`, `tokens`, `calibrationJson`, `diagnose`. Errors carry
the SDK's stable `code` (`needs_connection`, `microphone_denied`, `invalid_key`, ... see
<https://sdk.quranlab.ai/docs/errors>) or this module's own (`missing_key`, `not_prepared`, `no_take`,
`reference_missing`, `unsupported`).

## Rules we must keep (licence NPL-1.3)

- Run it only on the learner's device. Never send recordings to our server to be scored by it.
- Keep results only for the learner's own progress, and share them only with the learner and their teacher.
- No paywall on anything it powers. Never present its output as a religious ruling: say feedback can be wrong and
  the teacher decides.
- The SDK always sends anonymous usage counts to Quran Lab, and it asks every learner (no app can opt out) whether
  to share their recitation audio with Quran Lab. Nothing is sent unless the learner taps "Share".
