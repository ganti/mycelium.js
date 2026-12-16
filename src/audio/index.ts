export type { Analysis } from './analyze.js';
export { analyze, setCrossover } from './analyze.js';
export {
  type AttachOptions,
  attachMusic,
  type MusicHandle,
  SONG_PLACEHOLDER,
} from './attach.js';
export type { Program, TriggerResult } from './compile.js';
export { compile } from './compile.js';
export type {
  CvKey,
  GateKey,
  MusicConfig,
  SignalWindow,
  Source,
  Trigger,
} from './config.js';
export {
  connectedCvs,
  DEFAULT_CONFIG,
  fromHash,
  MAX_PER_OUTPUT,
  normalizeConfig,
  toHash,
} from './config.js';
export type { Driver } from './driver.js';
export { createDriver } from './driver.js';
