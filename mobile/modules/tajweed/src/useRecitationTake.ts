import { useCallback, useEffect, useRef, useState } from 'react';

import { addChunkListener, addTakeEventListener, cancelTake, finishTake, isAvailable, prepare, startTake } from './api';
import type { DecodedLayer, ModelInfo, TakeEndReason, TakeOptions } from './Tajweed.types';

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
 * const take = useRecitationTake({ endOnSilenceMs: 1500 });
 * <Button title="Recite" onPress={take.start} disabled={take.status !== 'ready'} />
 * <Button title="Stop" onPress={take.stop} />
 * <Text>{take.heard?.text}</Text>
 * ```
 *
 * The hook prepares the model on mount (a download the first time). It returns what was heard; scoring is the
 * app's own judge, against `referenceWords(surah, ayah)`.
 */
export function useRecitationTake(options: TakeOptions = {}) {
  const available = isAvailable();
  const [state, setState] = useState<RecitationTakeState>({
    available,
    status: 'idle',
    model: null,
    heard: null,
    endReason: null,
    error: null,
  });
  const mounted = useRef(true);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  // finishTake() may be asked twice (the Stop button and the take's own 'ended' event): run it once per take.
  const finishing = useRef<Promise<void> | null>(null);

  const update = useCallback((patch: Partial<RecitationTakeState>) => {
    if (mounted.current) setState((s) => ({ ...s, ...patch }));
  }, []);

  const fail = useCallback(
    (e: unknown) => {
      const err = e as { code?: string; message?: string };
      update({ status: 'error', error: { code: err.code ?? 'unknown', message: err.message ?? String(e) } });
    },
    [update]
  );

  const collect = useCallback(() => {
    if (!finishing.current) {
      update({ status: 'finishing' });
      finishing.current = finishTake()
        .then((heard) => update({ heard, status: 'ready' }))
        .catch((e) => {
          // The take was already collected.
          if ((e as { code?: string }).code === 'no_take') update({ status: 'ready' });
          else fail(e);
        });
    }
    return finishing.current;
  }, [update, fail]);

  useEffect(() => {
    mounted.current = true;
    if (!available) return;

    update({ status: 'preparing' });
    prepare()
      .then((model) => update({ status: 'ready', model, error: null }))
      .catch(fail);

    const chunks = addChunkListener((chunk) => update({ heard: chunk.decoded }));
    const events = addTakeEventListener((event) => {
      if (event.type !== 'ended') return;
      // The take ended by itself (silence, the app went to the background, ...): collect the final result.
      update({ endReason: event.reason });
      collect();
    });

    return () => {
      mounted.current = false;
      chunks.remove();
      events.remove();
      cancelTake().catch(() => {});
    };
  }, [available, update, fail, collect]);

  const start = useCallback(async () => {
    finishing.current = null;
    update({ heard: null, endReason: null, error: null, status: 'listening' });
    try {
      await startTake(optionsRef.current);
    } catch (e) {
      fail(e);
    }
  }, [update, fail]);

  const stop = useCallback(() => collect(), [collect]);

  const cancel = useCallback(async () => {
    await cancelTake();
    update({ status: 'ready', heard: null });
  }, [update]);

  return { ...state, start, stop, cancel };
}
