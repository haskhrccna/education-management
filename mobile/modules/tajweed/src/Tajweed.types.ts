/**
 * Shapes returned by the Tajweed native module (iOS only for now).
 *
 * The SDK recognises only: it reports what the model heard. It never scores a recitation; the app's own judge
 * compares `DecodedLayer` with `ReferenceWord[]` for the ayah, using the thresholds in `calibrationJson()`.
 */

export type Backend = {
  /** `cpu` (the exact CPU engine) or `accelerator` (the Neural Engine's build on iOS). */
  kind: string;
  /** `cpu`, `coreml` or `coreml-compact`. */
  name: string;
  /** `cpu`, `downloading`, `compiling`, `testing`, `loading`, `promoted` or `demoted`. */
  stage: string;
  reason?: string | null;
};

export type ModelInfo = {
  id: string;
  version: string;
  build: string;
  contexts: string[];
  defaultContext: string;
  backend: Backend;
  hasReference: boolean;
  hasCalibration: boolean;
};

export type VocabularyInfo = {
  /** Token names, indexed by token id. */
  names: string[];
  blank: number;
  wordBar?: number | null;
};

/** A token the model heard: a run of 40 ms frames with the same top token. Times are ms from the take's start. */
export type HeardToken = {
  id: number;
  name: string;
  firstMs: number;
  peakMs: number;
  lastMs: number;
  /** 0 to 1, from the `conf` head. */
  confidence?: number | null;
};

export type HeardWord = {
  index: number;
  text: string;
  /** Indexes into `DecodedLayer.tokens`. */
  tokens: number[];
  firstMs: number;
  lastMs: number;
  /** The lowest token confidence of the word. */
  confidence?: number | null;
};

/** What the model heard in the take so far. */
export type DecodedLayer = {
  /** Token names joined by spaces. */
  text: string;
  tokens: HeardToken[];
  words: HeardWord[];
  /** How many leading tokens will not change any more in this take. */
  settled: number;
  /** True on the take's last chunk. */
  isFinal: boolean;
};

export type TakeChunk = {
  /** 0, 1, 2, ... A gap means chunks were dropped because JS read late; `decoded` is still the whole take so far. */
  index: number;
  startMs: number;
  endMs: number;
  speech: boolean;
  backend: Backend;
  decoded: DecodedLayer;
};

export type TakeEndReason =
  'silence' | 'background' | 'hidden' | 'interrupted' | 'sourceEnd' | 'limit' | 'error' | 'unknown';

export type TakeEvent =
  | { type: 'speechStarted'; atMs: number }
  | { type: 'speechEnded'; atMs: number; silenceMs: number }
  | { type: 'interrupted'; cause: 'interruption' | 'routeChange' }
  | { type: 'resumed' }
  /** Chunks from `fromChunk` on come from another backend: replace what you kept for them. */
  | { type: 'backendChanged'; backend: Backend; fromChunk: number }
  | { type: 'ended'; reason: TakeEndReason; errorCode?: string | null; errorMessage?: string | null }
  | { type: 'unknown' };

export type TakeOptions = {
  /** The caller has verified that this learner may be offered Quran Lab's audio sharing prompt. */
  sharingConsentConfirmed?: boolean;
  /** Chunk length: `c8_l64` 160 ms, `c16_l64` 320 ms (default), `c24_*` 480 ms. Leave unset normally. */
  context?: string;
  /** End the take by itself after this much silence following speech: 500 to 60000. 1500 is a good start. */
  endOnSilenceMs?: number;
};

export type PrepareOptions = {
  /** The key from sdk.quranlab.ai. Leave unset to use the one the config plugin baked into the build. */
  key?: string;
  /** iOS only: false keeps every take on the CPU engine and never downloads the Neural Engine build. */
  accelerator?: boolean;
};

export type ReferenceUnitFlags = {
  /** A shadda: the unit is the single consonant, held. */
  geminate: boolean;
  qalqalahSite: boolean;
  /** 0 none, 1 sughra, 2 kubra. */
  qalqalah: number;
  /** 0 none, 1 plain, 2 mushaddadah, 3 ikhfa, 4 idgham with ghunna. */
  ghunna: number;
  /** 0 thin, 1 heavy, 2 low heavy. */
  tafkheem: number;
};

export type ReferenceMadd = {
  /** Index into the word's `units`. */
  unit: number;
  maddClass: 'fixed2' | 'muttasil' | 'free' | 'lazim' | 'consonant_length';
  kind: 'fixed' | 'free';
  /** Counts the rules allow (0 to 7). */
  allowed: number[];
  /** Counts a judge accepts. */
  accepted: number[];
  canonical: number;
  maddLetter: boolean;
};

export type ReferenceForm = {
  start: 'ibtida' | 'wasl';
  end: 'waqf' | 'wasl';
  mode: 'plain' | 'sukun' | 'rawm' | 'ishmam';
  crossAyah: boolean;
  /** The khilaf reading this form belongs to, if any. */
  wajh?: string | null;
  units: number[];
};

/** One phonetic word of an ayah, as the reference expects it. Unit ids are token ids (see `tokens()`). */
export type ReferenceWord = {
  index: number;
  offset: number;
  units: number[];
  flags: ReferenceUnitFlags[];
  madd: ReferenceMadd[];
  forms: ReferenceForm[];
  stoppableAfter: boolean;
};

export type DownloadProgress = { done: number; total: number };

export type TajweedModuleEvents = {
  onChunk: (data: { takeId: string; chunk: TakeChunk }) => void;
  onTakeEvent: (data: { takeId: string; event: TakeEvent }) => void;
  onDownloadProgress: (progress: DownloadProgress) => void;
};

/**
 * Error codes are the SDK's stable codes (`needs_connection`, `microphone_denied`, `invalid_key`, `session_open`,
 * ... see https://sdk.quranlab.ai/docs/errors) plus this module's own: `missing_key`, `not_prepared`, `no_take`,
 * `reference_missing`, `consent_required`, `unsupported`.
 */
export type TajweedErrorCode = string;
