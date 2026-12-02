/**
 * DL 引擎公共出口（T05）：ORT 加载器 / OnnxRunner / 预处理 / 后处理。
 * feature 层与执行器（T08 onnxDetect/onnxSegment）统一从本出口取用，
 * 不深链引用各实现文件。
 */
export { detectBackend, loadOrt } from './ortLoader';
export type { OrtModule } from './ortLoader';
export { OnnxRunner } from './onnxRunner';
export { imageToTensor, DEFAULT_NORMALIZE } from './preprocess';
export {
  detectPostprocess,
  segmentPostprocess,
  assertThresholds,
} from './postprocess';
export type {
  OrtBackend,
  OrtTensor,
  NormalizeCfg,
  PostprocessMeta,
} from '@shared/contracts/dl';
