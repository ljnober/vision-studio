/**
 * threshold —— 阈值分割工具块（T06，统一契约 NodeExecutor）。
 * 冻结 paramSchema（ARCHITECTURE.md 2.2）：
 *   method(select: fixed/otsu/adaptive_mean/adaptive_gauss, 默认 otsu) ·
 *   value(slider 0-255, 127) · blockSize(slider 3-99 奇数, 11) ·
 *   c(slider 1-50, 5) · invert(switch, false)
 * 输出：单通道 CV_8U 二值/灰度图（图像进图像出）。
 */
import {
  boolParam,
  ensureOutput8U,
  intParam,
  numParam,
  requireCv,
  requireImageMat,
  selectParam,
  toGray8U,
} from './internal';
import { errCancelled } from '@shared/errors';
import { OUTPUT_PORT_ID } from '@shared/constants';
import type {
  ExecutionContext,
  NodeExecutor,
  NodeResult,
  ParamField,
  ToolMeta,
} from '@shared/contracts/executor';

/** 工具块元信息。 */
const META: ToolMeta = {
  kind: 'threshold',
  title: '阈值分割',
  category: 'traditional',
  description: '固定/Otsu/自适应阈值二值化，支持前景黑白反转。',
};

/** method 下拉选项（value 冻结）。 */
const METHOD_OPTIONS = [
  { label: '固定阈值', value: 'fixed' },
  { label: 'Otsu 自动阈值', value: 'otsu' },
  { label: '自适应（均值）', value: 'adaptive_mean' },
  { label: '自适应（高斯）', value: 'adaptive_gauss' },
] as const;

/** 参数面板字段（key 冻结不可改）。 */
const PARAM_SCHEMA: readonly ParamField[] = [
  { key: 'method', label: '阈值方法', type: 'select', default: 'otsu', options: METHOD_OPTIONS },
  { key: 'value', label: '阈值', type: 'slider', default: 127, min: 0, max: 255, step: 1, help: '仅固定阈值方法生效' },
  { key: 'blockSize', label: '邻域窗口', type: 'slider', default: 11, min: 3, max: 99, step: 2, help: '自适应方法生效，奇数' },
  { key: 'c', label: '常数 C', type: 'slider', default: 5, min: 1, max: 50, step: 1, help: '自适应方法生效，从均值/加权均值减去' },
  { key: 'invert', label: '黑白反转', type: 'switch', default: false },
];

/** 阈值分割执行器。 */
export const threshold: NodeExecutor = {
  meta: META,
  paramSchema: PARAM_SCHEMA,

  async run(ctx: ExecutionContext): Promise<NodeResult> {
    if (ctx.signal.aborted) {
      throw errCancelled();
    }
    const cv = requireCv(ctx);
    const src = requireImageMat(ctx);
    const method = selectParam<'fixed' | 'otsu' | 'adaptive_mean' | 'adaptive_gauss'>(
      ctx.params,
      PARAM_SCHEMA[0] as ParamField,
      'otsu',
    );
    const value = numParam(ctx.params, 'value', 127, 0, 255);
    const blockSize = intParam(ctx.params, 'blockSize', 11, 3, 99, true);
    const c = numParam(ctx.params, 'c', 5, 1, 50);
    const invert = boolParam(ctx.params, 'invert', false);
    const binaryFlag = invert ? cv.THRESH_BINARY_INV : cv.THRESH_BINARY;

    const gray = toGray8U(cv, src);
    const dst = new cv.Mat();
    try {
      switch (method) {
        case 'fixed':
          cv.threshold(gray, dst, value, 255, binaryFlag);
          break;
        case 'otsu':
          // Otsu 时 thresh 参数被忽略（传 0），标志位组合 THRESH_OTSU
          cv.threshold(gray, dst, 0, 255, cv.THRESH_OTSU | binaryFlag);
          break;
        case 'adaptive_mean':
          cv.adaptiveThreshold(gray, dst, 255, cv.ADAPTIVE_THRESH_MEAN_C, binaryFlag, blockSize, c);
          break;
        case 'adaptive_gauss':
          cv.adaptiveThreshold(gray, dst, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, binaryFlag, blockSize, c);
          break;
      }
      ctx.onProgress?.(1);
      return { outputs: [{ port: OUTPUT_PORT_ID, mat: ensureOutput8U(cv, dst) }] };
    } finally {
      // 契约允许消耗输入副本；dst 错误路径就地释放
      gray.delete();
      dst.delete();
    }
  },
};

export default threshold;
