import { requireOptionalNativeModule, type EventSubscription, type NativeModule } from 'expo-modules-core';

import type {
  DecodedLayer,
  DownloadProgress,
  ModelInfo,
  PrepareOptions,
  ReferenceWord,
  TajweedModuleEvents,
  TakeChunk,
  TakeEvent,
  TakeOptions,
  VocabularyInfo,
} from './Tajweed.types';

export * from './Tajweed.types';

declare class TajweedNativeModule extends NativeModule<TajweedModuleEvents> {
  isSupported(): boolean;
  prepare(key: string | null, accelerator: boolean | null): Promise<ModelInfo>;
  prefetch(key: string | null, accelerator: boolean | null): Promise<void>;
  fetchReference(): Promise<void>;
  referenceWords(surah: number, ayah: number): Promise<ReferenceWord[]>;
  tokens(): Promise<VocabularyInfo>;
  calibrationJson(): Promise<string | null>;
  startTake(id: string, options: TakeOptions): Promise<void>;
  finishTake(id: string): Promise<DecodedLayer>;
  cancelTake(id: string): Promise<void>;
  diagnose(): Promise<string>;
}

// Null on Android (iOS only for now), on the web build and in Expo Go: the SDK needs an iOS development or
// store build.
const native = requireOptionalNativeModule<TajweedNativeModule>('Tajweed');

class UnsupportedError extends Error {
  code = 'unsupported';
  constructor() {
    super('On-device recitation recognition is not available here (Android, web, Expo Go or an unsupported device).');
  }
}

function requireNative(): TajweedNativeModule {
  if (!native || !native.isSupported()) throw new UnsupportedError();
  return native;
}

/** Whether recognition can run on this device and build. Check it before showing any recitation-feedback UI. */
export function isAvailable(): boolean {
  return !!native && native.isSupported();
}

/**
 * Opens the model, downloading it on first use (about 55 MB; needs a connection the first time).
 * Safe to call more than once: later calls return the same model at once.
 */
export function prepare(options: PrepareOptions = {}): Promise<ModelInfo> {
  return requireNative().prepare(options.key ?? null, options.accelerator ?? null);
}

/** Downloads the model ahead of use (e.g. on Wi-Fi at first launch). Progress arrives on `addDownloadProgressListener`. */
export function prefetch(options: PrepareOptions = {}): Promise<void> {
  return requireNative().prefetch(options.key ?? null, options.accelerator ?? null);
}

/** Downloads the reference data (about 1 MB, once). Call after `prepare()` and before `referenceWords()`. */
export function fetchReference(): Promise<void> {
  return requireNative().fetchReference();
}

/** What a correct recitation of the ayah contains, word by word. Data for the app's own judge. */
export function referenceWords(surah: number, ayah: number): Promise<ReferenceWord[]> {
  return requireNative().referenceWords(surah, ayah);
}

/** The model's vocabulary, to turn unit and token ids into names. */
export function tokens(): Promise<VocabularyInfo> {
  return requireNative().tokens();
}

/** Quran Lab's measured thresholds for this model (calibration.json), or null. */
export function calibrationJson(): Promise<string | null> {
  return requireNative().calibrationJson();
}

let sequence = 0;

/** Each consumer owns a separate handle. Native events can arrive after a new take has started. */
export function createTakeHandle() {
  let current: { id: string; opened: Promise<void>; finishing?: Promise<DecodedLayer> } | undefined;
  return {
    async start(options: TakeOptions) {
      const module = requireNative();
      if (current) throw Object.assign(new Error('A take is active'), { code: 'session_open' });
      if (!options.sharingConsentConfirmed) {
        throw Object.assign(new Error('Audio sharing permission is required'), { code: 'consent_required' });
      }
      const id = `${Date.now()}-${++sequence}`;
      const take = { id, opened: module.startTake(id, options) };
      current = take;
      try {
        await take.opened;
        // Expo may schedule cancel before start even reaches the native actor.
        if (current !== take) await module.cancelTake(id);
      } catch (error) {
        if (current === take) current = undefined;
        throw error;
      }
    },
    finish() {
      const module = requireNative();
      const take = current;
      if (!take) return Promise.reject(Object.assign(new Error('No take is open'), { code: 'no_take' }));
      take.finishing ??= take.opened
        .then(() => module.finishTake(take.id))
        .finally(() => {
          if (current === take) current = undefined;
        });
      return take.finishing;
    },
    async cancel() {
      const module = requireNative();
      const take = current;
      current = undefined;
      if (take) await module.cancelTake(take.id);
    },
    onChunk(listener: (chunk: TakeChunk) => void) {
      return requireNative().addListener('onChunk', ({ takeId, chunk }) => {
        if (takeId === current?.id && !current?.finishing) listener(chunk);
      });
    },
    onEvent(listener: (event: TakeEvent) => void) {
      return requireNative().addListener('onTakeEvent', ({ takeId, event }) => {
        if (takeId === current?.id) listener(event);
      });
    },
  };
}

const manual = createTakeHandle();

/** Starting while another take is open rejects with session_open. */
export function startTake(options: TakeOptions = {}): Promise<void> {
  return manual.start(options);
}

/** Stops the take (or collects one that ended by itself) and returns what the model heard in the whole take. */
export function finishTake(): Promise<DecodedLayer> {
  return manual.finish();
}

/** Stops the take and keeps nothing. */
export function cancelTake(): Promise<void> {
  return manual.cancel();
}

/** A report of where the SDK stands (no audio, text or identifiers), for bug reports. */
export function diagnose(): Promise<string> {
  return requireNative().diagnose();
}

export function addChunkListener(listener: (chunk: TakeChunk) => void): EventSubscription {
  return manual.onChunk(listener);
}

export function addTakeEventListener(listener: (event: TakeEvent) => void): EventSubscription {
  return manual.onEvent(listener);
}

export function addDownloadProgressListener(listener: (progress: DownloadProgress) => void): EventSubscription {
  return requireNative().addListener('onDownloadProgress', listener);
}
