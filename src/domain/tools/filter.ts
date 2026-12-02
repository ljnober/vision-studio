/**
 * filter —— 平滑滤波工具块（T06，统一契约 NodeExecutor）。
 * 冻结 paramSchema（ARCHITECTURE.md 2.2）：
 *   method(select: gaussian/median/box/bilateral, 默认 gaussian) ·
 *   ksize(slider 1-31 奇数, 5) · sigma(slider 0-50, 1.5，bilateral 时= sigmaColor) ·
 *   sigmaSpace(slider 0-50, 1.5，仅 bilateral)
 * 通道策略：CV_8U 输入按原通道滤波（1/3/4ch 均支持）；非 8U 先灰度化；
 * 输出通道数与滤波输入一致（非 8U 输入输出为灰度 CV_8U）。
 */
import {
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
import type { CvMat } from '@engine/cv/cvTypes';
import type {
  ExecutionContext,
  NodeExecutor,
  NodeResult,
  ParamField,
  ToolMeta,
} from '@shared/contracts/executor';

/** 工具块元信息。 */
const META: ToolMeta = {
  kind: 'filter',
  title: '平滑滤波',
  category: 'traditional',
  description: '高斯/中值/均值/双边滤波，用于降噪或保边平滑。',
};

/** method 选项（value 冻结）。 */
const METHOD_OPTIONS = [
  { label: '高斯滤波', value: 'gaussian' },
  { label: '中值滤波', value: 'median' },
  { label: '均值滤波', value: 'box' },
  { label: '双边滤波', value: 'bilateral' },
] as const;

type FilterMethod = (typeof METHOD_OPTIONS)[number]['value'];

/** 参数面板字段（key 冻结不可改）。 */
const PARAM_SCHEMA: readonly ParamField[] = [
  { key: 'method', label: '滤波方法', type: 'select', default: 'gaussian', options: METHOD_OPTIONS },
  { key: 'ksize', label: '核尺寸', type: 'slider', default: 5, min: 1, max: 31, step: 2, help: '奇数；双边滤波时为邻域直径' },
  { key: 'sigma', label: 'Sigma', type: 'slider', default: 1.5, min: 0, max: 50, step: 0.5, help: '高斯=σX/σY；双边=颜色σ' },
  { key: 'sigmaSpace', label: '空间 Sigma', type: 'slider', default: 1.5, min: 0, max: 50, step: 0.5, help: '仅双边滤波生效' },
];

/**
 * 滤波输入规整：恒返回新建 CV_8U Mat（已是 8U 也 clone，所有权明确归 run）。
 */
function ensureFilterInput(cv: NonNullable<ExecutionContext['cv']>, mat: CvMat): CvMat {
  if (mat.type() === cv.CV_8U) {
    return mat.clone();
  }
  return toGray8U(cv, mat);
}

/** filter 执行器。 */
export const filter: NodeExecutor = {
  meta: META,
  paramSchema: PARAM_SCHEMA,

  async run(ctx: ExecutionContext): Promise<NodeResult> {
    if (ctx.signal.aborted) {
      throw errCancelled();
    }
    const cv = requireCv(ctx);
    const src = requireImageMat(ctx);
    const method = selectParam<FilterMethod>(ctx.params, PARAM_SCHEMA[0] as ParamField, 'gaussian');
    const ksize = intParam(ctx.params, 'ksize', 5, 1, 31, true);
    const sigma = numParam(ctx.params, 'sigma', 1.5, 0, 50);
    const sigmaSpace = numParam(ctx.params, 'sigmaSpace', 1.5, 0, 50);

    const input = ensureFilterInput(cv, src);
    // 双边滤波要求 1/3 通道；4ch 预收敛为灰度（独立所有权，finally 配对释放）
    const needGray = method === 'bilateral' && input.channels() === 4;
    const work = needGray ? toGray8U(cv, input) : input;
    const dst = new cv.Mat();
    try {
      const k = new cv.Size(ksize, ksize);
      switch (method) {
        case 'gaussian':
          // sigma=0 时按核尺寸自动推算；这里透传用户值（0 表示自动）
          cv.GaussianBlur(work, dst, k, sigma, sigma, cv.BORDER_DEFAULT);
          break;
        case 'median':
          cv.medianBlur(work, dst, ksize);
          break;
        case 'box':
          cv.boxFilter(work, dst, -1, k, new cv.Point(-1, -1), true, cv.BORDER_DEFAULT);
          break;
        case 'bilateral':
          cv.bilateralFilter(work, dst, ksize, sigma, sigmaSpace, cv.BORDER_DEFAULT);
          break;
      }
      ctx.onProgress?.(1);
      return { outputs: [{ port: OUTPUT_PORT_ID, mat: ensureOutput8U(cv, dst) }] };
    } finally {
      if (needGray && work !== input) {
        work.delete();
      }
      input.delete();
      dst.delete();
    }
  },
};

export default filter;
