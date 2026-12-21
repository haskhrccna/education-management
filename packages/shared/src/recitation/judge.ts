/**
 * The recitation judge: compares what the TajweedFormer model heard with what the recited ayat contain, word by
 * word, and gives a 0-100 accuracy score.
 *
 * Pure and platform-free: the mobile app runs it on the learner's device (the model's licence forbids processing
 * recordings on a server), and the server shares its result types.
 *
 * Scope: hifz accuracy only (wrong, skipped and added words). Tajweed rules (madd lengths, ghunna, qalqalah) need
 * the model's attribute heads and are not judged here. The result is automatic feedback that can be wrong: show it
 * as such, and leave the decision to the teacher.
 */

/** A word the model heard: its units (token ids, no word bar) and how sure the model was (0 to 1). */
export interface HeardWord {
  units: number[];
  /** The lowest token confidence of the word. Missing: treated as confident. */
  confidence?: number | null;
}

/** A word of the recited ayat: every legal form of it (canonical first), as units. */
export interface ExpectedWord {
  ayah: number;
  /** The word's index within its ayah, from 0. */
  index: number;
  forms: number[][];
}

export type JudgedWordStatus = 'correct' | 'mistake' | 'missed' | 'unclear';

export interface JudgedWord {
  ayah: number;
  index: number;
  status: JudgedWordStatus;
  /** What was heard in its place; null when the word was missed. */
  heard: number[] | null;
}

export interface JudgedAyah {
  ayah: number;
  words: number;
  /** Words recited wrongly or skipped. */
  mistakes: number;
  /** Mismatches the model was unsure of: not counted as mistakes. */
  unclear: number;
  correct: boolean;
}

export interface RecitationJudgement {
  /** 0 to 100; null when no words were expected. */
  score: number | null;
  /** One entry per expected word, in order. */
  words: JudgedWord[];
  /** Heard words that match no expected word (counted against the score). */
  extraWords: number;
  /** Heard words that repeat a neighbouring expected word, as in a self-correction (not counted). */
  repeatedWords: number;
  ayat: JudgedAyah[];
}

export interface JudgeOptions {
  /** Below this confidence a mismatch is `unclear`, not a `mistake`. Default 0.5. */
  confidenceFloor?: number;
}

const DEFAULT_CONFIDENCE_FLOOR = 0.5;
/** The cost of skipping an expected word or adding a heard one, against at most 1 for a wrong word. */
const GAP_COST = 1;

/** Levenshtein distance between two unit sequences. */
function editDistance(a: number[], b: number[]): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** How far a heard word is from the closest legal form of an expected word: 0 (a match) to 1. */
function wordDistance(heard: number[], expected: ExpectedWord): number {
  let best = Infinity;
  for (const form of expected.forms) {
    const d = editDistance(heard, form) / Math.max(form.length, heard.length, 1);
    if (d < best) best = d;
    if (best === 0) break;
  }
  return best === Infinity ? 1 : best;
}

type Step = 'match' | 'skip' | 'extra';

/**
 * Aligns heard words with expected words (global alignment, word-level edit distance) and returns, per expected
 * word, the index of the heard word matched to it (or -1), plus the heard words left unmatched.
 */
function align(heard: HeardWord[], expected: ExpectedWord[]) {
  const n = heard.length;
  const m = expected.length;
  const dist: number[][] = heard.map((h) => expected.map((e) => wordDistance(h.units, e)));
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const step: Step[][] = Array.from({ length: n + 1 }, () => new Array<Step>(m + 1).fill('match'));

  for (let i = 1; i <= n; i++) {
    cost[i][0] = i * GAP_COST;
    step[i][0] = 'extra';
  }
  for (let j = 1; j <= m; j++) {
    cost[0][j] = j * GAP_COST;
    step[0][j] = 'skip';
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const match = cost[i - 1][j - 1] + dist[i - 1][j - 1];
      const skip = cost[i][j - 1] + GAP_COST;
      const extra = cost[i - 1][j] + GAP_COST;
      // On a tie prefer a match, then an extra heard word over a skipped expected one.
      if (match <= skip && match <= extra) {
        cost[i][j] = match;
        step[i][j] = 'match';
      } else if (extra <= skip) {
        cost[i][j] = extra;
        step[i][j] = 'extra';
      } else {
        cost[i][j] = skip;
        step[i][j] = 'skip';
      }
    }
  }

  const matchOf = new Array<number>(m).fill(-1);
  const unmatched: number[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const s = step[i][j];
    if (s === 'match' && i > 0 && j > 0) {
      matchOf[j - 1] = i - 1;
      i--;
      j--;
    } else if (s === 'extra' && i > 0) {
      unmatched.push(i - 1);
      i--;
    } else {
      j--;
    }
  }
  unmatched.reverse();
  return { matchOf, unmatched, dist };
}

export function judgeRecitation(
  heard: HeardWord[],
  expected: ExpectedWord[],
  options: JudgeOptions = {}
): RecitationJudgement {
  const floor = options.confidenceFloor ?? DEFAULT_CONFIDENCE_FLOOR;
  if (expected.length === 0) {
    return { score: null, words: [], extraWords: 0, repeatedWords: 0, ayat: [] };
  }

  const { matchOf, unmatched, dist } = align(heard, expected);
  const matchedExpectedOf = new Map<number, number>();
  matchOf.forEach((h, e) => {
    if (h >= 0) matchedExpectedOf.set(h, e);
  });

  // An unmatched heard word is a repeat when it is (close to) the expected word matched just before or after it:
  // the learner said a word twice, or stumbled and said it again. Not penalised.
  let repeatedWords = 0;
  let extraWords = 0;
  for (const h of unmatched) {
    const neighbours = [h - 1, h + 1].map((n) => matchedExpectedOf.get(n)).filter((e): e is number => e !== undefined);
    const isRepeat = neighbours.some((e) => dist[h][e] <= 0.5);
    if (isRepeat) repeatedWords++;
    else extraWords++;
  }

  const words: JudgedWord[] = expected.map((e, j) => {
    const h = matchOf[j];
    if (h < 0) return { ayah: e.ayah, index: e.index, status: 'missed', heard: null };
    const heardWord = heard[h];
    let status: JudgedWordStatus;
    if (dist[h][j] === 0) {
      status = 'correct';
    } else if (repeatedNeighbourIsCorrect(h, j)) {
      // A stumble followed (or preceded) by the right word: the right one counts.
      status = 'correct';
    } else {
      const confidence = heardWord.confidence ?? 1;
      status = confidence < floor ? 'unclear' : 'mistake';
    }
    return { ayah: e.ayah, index: e.index, status, heard: heardWord.units };
  });

  /** Whether an unmatched heard word next to heard word `h` is an exact match for expected word `j`. */
  function repeatedNeighbourIsCorrect(h: number, j: number): boolean {
    return [h - 1, h + 1].some((n) => unmatched.includes(n) && dist[n][j] === 0);
  }

  const correct = words.filter((w) => w.status === 'correct').length;
  const unclear = words.filter((w) => w.status === 'unclear').length;
  const score = Math.round((100 * (correct + 0.5 * unclear)) / (expected.length + extraWords));

  const ayat: JudgedAyah[] = [];
  for (const w of words) {
    let a = ayat[ayat.length - 1];
    if (!a || a.ayah !== w.ayah) {
      a = { ayah: w.ayah, words: 0, mistakes: 0, unclear: 0, correct: true };
      ayat.push(a);
    }
    a.words++;
    if (w.status === 'mistake' || w.status === 'missed') a.mistakes++;
    if (w.status === 'unclear') a.unclear++;
    a.correct = a.mistakes === 0;
  }

  return { score, words, extraWords, repeatedWords, ayat };
}
