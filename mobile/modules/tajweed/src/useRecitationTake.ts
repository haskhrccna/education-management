import { useCallback, useEffect, useRef, useState } from 'react';

import { createTakeHandle, isAvailable, prepare } from './api';
import type { DecodedLayer, ModelInfo, PrepareOptions, TakeEndReason, TakeOptions } from './Tajweed.types';

export type RecitationTakeState = {
  /** False on Android (iOS only for now), web, Expo Go and unsupported devices: hide recitation feedback then. */
  available: boolean;
  status: 'idle' | 'preparing' | 'ready' | 'listening' | 'finishing' | 'error';
  model: ModelInfo | null;
  /** What the model heard so far in the current take (live), then the final layer once finished. */
  heard: DecodedLayer | null;
  /** Why the last take ended, when it ended by itself. */
  endReason: TakeEndReason | null;
  error: { code: string; message: string } | null;
};

/**
 * One recitation take at a time, from the microphone, with live output.
 *
 * ```tsx
 * const take = useRecitationTake({ sharingConsentConfirmed, endOnSilenceMs: 1500 });
 * <Button title="Recite" onPress={take.start} disabled={take.status !== 'ready'} />
 * <Button title="Stop" onPress={take.stop} />
 * <Text>{take.heard?.text}</Text>
 * ```
 *
 * The hook prepares the model on mount (a download the first time). It returns what was heard; scoring is the
 * app's own judge, against `referenceWords(surah, ayah)`.
 */
export function useRecitationTake(options: TakeOptions = {}, { key, accelerator }: PrepareOptions = {}) {
  const available = isAvailable() && options.sharingConsentConfirmed === true;
  const [take] = useState(createTakeHandle);
  const [state, setState] = useState<RecitationTakeState>({
    available,
    status: 'idle',
    model: null,
    heard: null,
    endReason: null,
    error: null,
  });
  const generation = useRef(0);
  const ready = useRef(false);
  const active = useRef(false);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const finishing = useRef<Promise<void> | null>(null);

  const update = useCallback((patch: Partial<RecitationTakeState>) => {
    setState((s) => ({ ...s, ...patch }));
  }, []);

  const fail = useCallback(
    (e: unknown) => {
      const err = e as { code?: string; message?: string };
      update({ status: 'error', error: { code: err.code ?? 'unknown', message: err.message ?? String(e) } });
    },
    [update]
  );

  const collect = useCallback(() => {
    if (!active.current) return Promise.resolve();
    const id = generation.current;
    if (!finishing.current) {
      update({ status: 'finishing' });
      finishing.current = take
        .finish()
        .then((heard) => {
          if (id === generation.current) update({ heard, status: 'ready' });
        })
        .catch((error) => {
          if (id === generation.current) fail(error);
        })
        .finally(() => {
          if (id === generation.current) active.current = false;
        });
    }
    return finishing.current;
  }, [update, fail, take]);

  useEffect(() => {
    const id = ++generation.current;
    update({
      available,
      status: available ? 'preparing' : 'idle',
      model: null,
      heard: null,
      error: null,
      endReason: null,
    });
    if (!available) return;
    prepare({ key, accelerator })
      .then((model) => {
        if (id !== generation.current) return;
        ready.current = true;
        update({ status: 'ready', model });
      })
      .catch((error) => {
        if (id === generation.current) fail(error);
      });

    const chunks = take.onChunk((chunk) => update({ heard: chunk.decoded }));
    const events = take.onEvent((event) => {
      if (event.type !== 'ended') return;
      // The take ended by itself (silence, the app went to the background, ...): collect the final result.
      update({ endReason: event.reason });
      collect();
    });

    return () => {
      ++generation.current;
      active.current = false;
      ready.current = false;
      chunks.remove();
      events.remove();
      void take.cancel().catch(() => console.warn('Recitation microphone cleanup failed'));
    };
  }, [available, update, fail, collect, take, key, accelerator]);

  const start = useCallback(async () => {
    if (!ready.current || active.current) return;
    const id = ++generation.current;
    active.current = true;
    finishing.current = null;
    update({ heard: null, endReason: null, error: null, status: 'listening' });
    try {
      await take.start(optionsRef.current);
    } catch (e) {
      if (id === generation.current) {
        active.current = false;
        fail(e);
      }
    }
  }, [update, fail, take]);

  const stop = useCallback(() => collect(), [collect]);

  const cancel = useCallback(async () => {
    if (!active.current) return;
    const id = ++generation.current;
    update({ status: 'finishing', heard: null, endReason: null });
    try {
      await take.cancel();
      if (id === generation.current) update({ status: 'ready' });
    } catch (error) {
      if (id === generation.current) fail(error);
    } finally {
      if (id === generation.current) active.current = false;
    }
  }, [update, take, fail]);

  return { ...state, available, start, stop, cancel };
}
