import { judgeRecitation, type ExpectedWord, type HeardWord } from '@quran-review/shared';

/**
 * The on-device recitation judge (shared, pure). Units are token ids of the TajweedFormer vocabulary; the
 * numbers here are arbitrary stand-ins for them.
 */

/** An expected word with one legal form (its canonical units). */
const exp = (ayah: number, index: number, ...forms: number[][]): ExpectedWord => ({ ayah, index, forms });

/** A heard word, confident by default. */
const heard = (units: number[], confidence = 0.95): HeardWord => ({ units, confidence });

// Ayah 1: three words; ayah 2: two words.
const AYAH1 = [exp(1, 0, [10, 11, 12]), exp(1, 1, [20, 21]), exp(1, 2, [30, 31, 32, 33])];
const AYAH2 = [exp(2, 0, [40, 41]), exp(2, 1, [50, 51, 52])];

describe('judgeRecitation', () => {
  it('scores a perfect recitation 100 with every word correct', () => {
    const result = judgeRecitation([heard([10, 11, 12]), heard([20, 21]), heard([30, 31, 32, 33])], AYAH1);

    expect(result.score).toBe(100);
    expect(result.words.map((w) => w.status)).toEqual(['correct', 'correct', 'correct']);
    expect(result.extraWords).toBe(0);
    expect(result.ayat).toEqual([{ ayah: 1, words: 3, mistakes: 0, unclear: 0, correct: true }]);
  });

  it('marks a wrongly recited word as a mistake', () => {
    const result = judgeRecitation([heard([10, 11, 12]), heard([20, 99]), heard([30, 31, 32, 33])], AYAH1);

    expect(result.words.map((w) => w.status)).toEqual(['correct', 'mistake', 'correct']);
    expect(result.words[1].heard).toEqual([20, 99]);
    expect(result.score).toBe(67); // 2 of 3
    expect(result.ayat[0]).toMatchObject({ mistakes: 1, correct: false });
  });

  it('marks a skipped word as missed', () => {
    const result = judgeRecitation([heard([10, 11, 12]), heard([30, 31, 32, 33])], AYAH1);

    expect(result.words.map((w) => w.status)).toEqual(['correct', 'missed', 'correct']);
    expect(result.words[1].heard).toBeNull();
    expect(result.score).toBe(67);
  });

  it('counts an added word against the score', () => {
    const result = judgeRecitation(
      [heard([10, 11, 12]), heard([77, 78, 79]), heard([20, 21]), heard([30, 31, 32, 33])],
      AYAH1
    );

    expect(result.words.map((w) => w.status)).toEqual(['correct', 'correct', 'correct']);
    expect(result.extraWords).toBe(1);
    expect(result.score).toBe(75); // 3 of (3 + 1)
    expect(result.ayat[0].correct).toBe(true); // an added word is not a mistake in an expected word
  });

  it('does not penalise repeating a word (self-correction)', () => {
    const result = judgeRecitation(
      [heard([10, 11, 12]), heard([20, 21]), heard([20, 21]), heard([30, 31, 32, 33])],
      AYAH1
    );

    expect(result.score).toBe(100);
    expect(result.extraWords).toBe(0);
    expect(result.repeatedWords).toBe(1);
  });

  it('does not penalise a wrong attempt followed by the right word', () => {
    // The learner stumbles on word 2, then says it properly.
    const result = judgeRecitation(
      [heard([10, 11, 12]), heard([20, 99]), heard([20, 21]), heard([30, 31, 32, 33])],
      AYAH1
    );

    expect(result.words.map((w) => w.status)).toEqual(['correct', 'correct', 'correct']);
    expect(result.score).toBe(100);
    expect(result.repeatedWords).toBe(1);
  });

  it('accepts any legal form of a word, not only the canonical one', () => {
    // The last word read at a stop (waqf) drops its final unit.
    const withWaqf = [AYAH1[0], AYAH1[1], exp(1, 2, [30, 31, 32, 33], [30, 31, 32])];
    const result = judgeRecitation([heard([10, 11, 12]), heard([20, 21]), heard([30, 31, 32])], withWaqf);

    expect(result.score).toBe(100);
  });

  it('gives half credit and no mistake for a mismatch the model was unsure of', () => {
    const result = judgeRecitation([heard([10, 11, 12]), heard([20, 99], 0.3), heard([30, 31, 32, 33])], AYAH1);

    expect(result.words[1].status).toBe('unclear');
    expect(result.score).toBe(83); // (2 + 0.5) of 3
    expect(result.ayat[0]).toMatchObject({ mistakes: 0, unclear: 1, correct: true });
  });

  it('reports each ayah of a multi-ayah take on its own', () => {
    const result = judgeRecitation(
      [heard([10, 11, 12]), heard([20, 21]), heard([30, 31, 32, 33]), heard([40, 41]), heard([50, 51, 99])],
      [...AYAH1, ...AYAH2]
    );

    expect(result.ayat).toEqual([
      { ayah: 1, words: 3, mistakes: 0, unclear: 0, correct: true },
      { ayah: 2, words: 2, mistakes: 1, unclear: 0, correct: false },
    ]);
    expect(result.score).toBe(80); // 4 of 5
  });

  it('keeps the ayah of each word, including words of a later ayah that were missed', () => {
    const result = judgeRecitation(
      [heard([10, 11, 12]), heard([20, 21]), heard([30, 31, 32, 33])],
      [...AYAH1, ...AYAH2]
    );

    expect(result.words.slice(3).map((w) => [w.ayah, w.index, w.status])).toEqual([
      [2, 0, 'missed'],
      [2, 1, 'missed'],
    ]);
    expect(result.ayat[1]).toMatchObject({ mistakes: 2, correct: false });
  });

  it('scores 0 when nothing was heard', () => {
    const result = judgeRecitation([], AYAH1);

    expect(result.score).toBe(0);
    expect(result.words.every((w) => w.status === 'missed')).toBe(true);
  });

  it('gives no score when nothing was expected', () => {
    const result = judgeRecitation([heard([10, 11])], []);

    expect(result.score).toBeNull();
    expect(result.words).toEqual([]);
    expect(result.ayat).toEqual([]);
  });

  it('treats a heard word without a confidence as confident', () => {
    const result = judgeRecitation([{ units: [10, 11, 12] }, { units: [20, 99] }, { units: [30, 31, 32, 33] }], AYAH1);

    expect(result.words[1].status).toBe('mistake');
  });

  it('judges a full page (about 150 words) quickly', () => {
    // 15 ayat of 10 words, each word 5 units unique to it.
    const page: ExpectedWord[] = [];
    for (let a = 1; a <= 15; a++) {
      for (let w = 0; w < 10; w++) {
        const base = (a * 10 + w) * 10;
        page.push(exp(a, w, [base, base + 1, base + 2, base + 3, base + 4]));
      }
    }
    const recited: HeardWord[] = page.map((e) => heard(e.forms[0]));
    recited[20] = heard([1, 2, 3]); // a wrong word (ayah 3)
    recited.splice(60, 1); // a skipped word (ayah 7)
    recited.splice(100, 0, heard(recited[99].units)); // a repeat
    recited.push(heard([9, 9, 9])); // an added word at the end

    const started = Date.now();
    const result = judgeRecitation(recited, page);
    const elapsedMs = Date.now() - started;

    expect(result.words.filter((w) => w.status !== 'correct').map((w) => [w.ayah, w.index, w.status])).toEqual([
      [3, 0, 'mistake'],
      [7, 0, 'missed'],
    ]);
    expect(result.repeatedWords).toBe(1);
    expect(result.extraWords).toBe(1);
    expect(result.score).toBe(Math.round((100 * 148) / 151));
    expect(elapsedMs).toBeLessThan(500);
  });
});
