# tajweed (local Expo module, iOS only for now)

On-device Quranic recitation recognition through Quran Lab's
[TajweedFormer SDK for iOS](https://github.com/Quran-Lab/tajweedformer-apple).
The pod links the Swift package pinned in `package.json` under `sdk`. The app embeds `QuranLabCore.framework`.

It reports **what the model heard**: tokens with timing and confidence, grouped into words, live every 320 ms. It
does **not** score. Scoring is our own judge, built on `referenceWords(surah, ayah)` and `calibrationJson()`.

On Android, the web build and Expo Go the module is absent: `isAvailable()` is false and `useRecitationTake()`
returns `available: false`, so hide recitation feedback there. Android builds are not changed by this module.

## Setup

1. Get keys at <https://sdk.quranlab.ai> for `com.quranreview.app`: a production iOS key, and a **development** key
   for the iOS Simulator.
2. Set the key as an EAS environment variable (not in git): `QURANLAB_IOS_KEY`. The config plugin writes it into
   Info.plist at prebuild time. Without it, pass `prepare({ key })` from JS.
3. Enable **App Attest** on the App ID (`com.quranreview.app`) in the Apple Developer portal; the plugin adds the
   entitlement. EAS can sync it when it manages credentials.
4. Build a dev client: `npx expo prebuild --clean --platform ios` then `npx expo run:ios`, or
   `eas build --profile development --platform ios`. Expo Go cannot load it.

Requirements: iOS 15.1+ on arm64 (devices, Apple-silicon Simulator; Xcode 16+). The first `prepare()` downloads
~55 MB (68 MB on disk); iOS 18+ attested installs fetch ~76 MB more for the Neural Engine in the background.

## Use

**Release gate:** Keep learner access disabled until the guardian-consent policy explicitly covers
Quran Lab's sharing prompt and a signed device passes App Attest and microphone testing. The existing
recording-upload permission alone does not establish permission for third-party sharing. The caller must
provide a verified decision for the current learner. Omitting the decision disables the hook and makes
`startTake` reject with `consent_required`.

```tsx
import { useRecitationTake } from '@/modules/tajweed/src';

const take = useRecitationTake({ sharingConsentConfirmed, endOnSilenceMs: 1500 }, { key });
if (!take.available) return null; // Android, web, Expo Go, unsupported device
<Button title="Recite" onPress={take.start} disabled={take.status !== 'ready'} />
<Button title="Stop" onPress={take.stop} />
<Text>{take.heard?.text}</Text>
```

Lower level: `prepare`, `prefetch`, `startTake`, `finishTake`, `cancelTake`, `addChunkListener`,
`addTakeEventListener`, `fetchReference`, `referenceWords`, `tokens`, `calibrationJson`, `diagnose`. Errors carry
the SDK's stable `code` (`needs_connection`, `microphone_denied`, `invalid_key`, ... see
<https://sdk.quranlab.ai/docs/errors>) or this module's own (`missing_key`, `not_prepared`, `no_take`,
`reference_missing`, `unsupported`, `consent_required`, `session_open`). Omit the second hook argument for
a bundled key or a model already prepared with `prepare({ key })`. The first client configuration is reused
until the native module closes. Each hook owns its take; a second simultaneous start fails with `session_open`.

## Rules we must keep (licence NPL-1.3)

- Run it only on the learner's device. Never send recordings to our server to be scored by it.
- Keep results only for the learner's own progress, and share them only with the learner and their teacher.
- No paywall on anything it powers. Never present its output as a religious ruling: say feedback can be wrong and
  the teacher decides.
- The SDK always sends anonymous usage counts to Quran Lab, and it asks every learner (no app can opt out) whether
  to share their recitation audio with Quran Lab. Nothing is sent unless the learner taps "Share".
