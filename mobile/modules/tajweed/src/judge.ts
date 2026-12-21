import {
  judgeRecitation,
  type ExpectedWord,
  type HeardWord,
  type JudgeOptions,
  type RecitationJudgement,
} from '@quran-review/shared';

import { fetchReference, referenceWords, tokens } from './api';
import type { DecodedLayer } from './Tajweed.types';

export type AyahRange = { surah: number; ayahFrom: number; ayahTo: number };

let wordBarId: number | null | undefined;

async function getWordBar(): Promise<number | null> {
  if (wordBarId === undefined) wordBarId = (await tokens()).wordBar ?? null;
  return wordBarId;
}

/** The words of the heard take, as the judge reads them: units per word (no word bars) and confidence. */
export function heardWordsOf(decoded: DecodedLayer, wordBar: number | null): HeardWord[] {
  return decoded.words
    .map((word) => ({
      units: word.tokens
        .map((i) => decoded.tokens[i]?.id)
        .filter((id): id is number => id !== undefined && id !== wordBar),
      confidence: word.confidence ?? null,
    }))
    .filter((word) => word.units.length > 0);
}

/** Every word of the ayat in the range, each with all its legal forms (canonical first). */
export async function expectedWordsOf({ surah, ayahFrom, ayahTo }: AyahRange): Promise<ExpectedWord[]> {
  if (ayahTo < ayahFrom) throw new Error(`Empty ayah range ${surah}:${ayahFrom}-${ayahTo}`);
  await fetchReference(); // once; later calls return at once
  const expected: ExpectedWord[] = [];
  for (let ayah = ayahFrom; ayah <= ayahTo; ayah++) {
    for (const word of await referenceWords(surah, ayah)) {
      const forms = [word.units];
      for (const form of word.forms) {
        if (!forms.some((f) => sameUnits(f, form.units))) forms.push(form.units);
      }
      expected.push({ ayah, index: word.index, forms });
    }
  }
  return expected;
}

function sameUnits(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((u, i) => u === b[i]);
}

/**
 * Judges a finished take against the ayat it was meant to cover: which words were right, wrong, skipped or added,
 * and a 0-100 accuracy score. Runs on the device. Automatic feedback can be wrong: show it as such and leave the
 * decision to the teacher.
 */
export async function judgeTake(
  decoded: DecodedLayer,
  range: AyahRange,
  options?: JudgeOptions
): Promise<RecitationJudgement> {
  const [wordBar, expected] = await Promise.all([getWordBar(), expectedWordsOf(range)]);
  return judgeRecitation(heardWordsOf(decoded, wordBar), expected, options);
}
