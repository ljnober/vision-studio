/**
 * canny —— 边缘检测工具块（T06，统一契约 NodeExecutor）。
 * 冻结 paramSchema（ARCHITECTURE.md 2.2）：
 *   low(slider 0-500, 50) · high(slider 0-500, 150) ·
 *   aperture(select: 3/5/7, 3) · l2(switch, false)
 * 输出：单通道 CV_8U 边缘图。
 */
import {
  boolParam,
  ensureOutput8U,
  numParam,
  requireCv,
  requireImageMat,
  selectParam,
  toGray8U,
} from './internal';
import { errCancelled, errInvalidParams } from '@shared/errors';
import { OUTPUT_PORT_ID } from '@shared/constants';
import type { NodeParams } from '@shared/types';
import type {
  ExecutionContext,
  NodeExecutor,
  NodeResult,
  ParamField,
  ToolMeta,
} from '@shared/contracts/executor';

/** 工具块元信息。 */
const META: ToolMeta = {
  kind: 'canny',
  title: '边缘检测',
  category: 'traditional',
  description: 'Canny 边缘检测，输出二值边缘图，可调双阈值与 Sobel 核尺寸。',
};

/** 参数面板字段（key 冻结不可改）。 */
const PARAM_SCHEMA: readonly ParamField[] = [
  { key: 'low', label: '低阈值', type: 'slider', default: 50, min: 0, max: 500, step: 1 },
  { key: 'high', label: '高阈值', type: 'slider', default: 150, min: 0, max: 500, step: 1 },
  {
    key: 'aperture',
    label: 'Sobel 核尺寸',
    type: 'select',
    default: '3',
    options: [
      { label: '3×3', value: '3' },
      { label: '5×5', value: '5' },
      { label: '7×7', value: '7' },
    ],
  },
  { key: 'l2', label: 'L2 梯度', type: 'switch', default: false, help: '开启后梯度幅值用 L2 范数（更精确，稍慢）' },
];

/** 解析 aperture 选项（'3'/'5'/'7'，非法回退 3）。 */
function parseAperture(params: NodeParams): number {
  const field = PARAM_SCHEMA[2] as ParamField;
  const raw = selectParam<'3' | '5' | '7'>(params, field, '3');
  const n = Number(raw);
  return n === 5 || n === 7 ? n : 3;
}

/** canny 执行器。 */
export const canny: NodeExecutor = {
  meta: META,
  paramSchema: PARAM_SCHEMA,

  async run(ctx: ExecutionContext): Promise<NodeResult> {
    if (ctx.signal.aborted) {
      throw errCancelled();
    }
    const cv = requireCv(ctx);
    const src = requireImageMat(ctx);
    const low = numParam(ctx.params, 'low', 50, 0, 500);
    const high = numParam(ctx.params, 'high', 150, 0, 500);
    if (high < low) {
      throw errInvalidParams('高阈值不能小于低阈值');
    }
    const aperture = parseAperture(ctx.params);
    const l2 = boolParam(ctx.params, 'l2', false);

    const gray = toGray8U(cv, src);
    const dst = new cv.Mat();
    try {
      cv.Canny(gray, dst, low, high, aperture, l2);
      ctx.onProgress?.(1);
      return { outputs: [{ port: OUTPUT_PORT_ID, mat: ensureOutput8U(cv, dst) }] };
    } finally {
      gray.delete();
      dst.delete();
    }
  },
};

export default canny;
