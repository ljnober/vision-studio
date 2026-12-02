/**
 * morphology —— 形态学操作工具块（T06，统一契约 NodeExecutor）。
 * 冻结 paramSchema（ARCHITECTURE.md 2.2）：
 *   op(select: erode/dilate/open/close/gradient/tophat/blackhat, 默认 open) ·
 *   kernelW(slider 1-31 奇数, 3) · kernelH(slider 1-31 奇数, 3) ·
 *   iterations(number 1-10, 1)
 * 输入先灰度化（形态学按前景/背景语义定义在灰度/二值域）；
 * 输出：单通道 CV_8U。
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
import type {
  ExecutionContext,
  NodeExecutor,
  NodeResult,
  ParamField,
  ToolMeta,
} from '@shared/contracts/executor';

/** 工具块元信息。 */
const META: ToolMeta = {
  kind: 'morphology',
  title: '形态学操作',
  category: 'traditional',
  description: '腐蚀/膨胀/开闭/梯度/顶帽/黑帽，矩形核，可调迭代次数。',
};

/** op 选项（value 冻结）。 */
const OP_OPTIONS = [
  { label: '腐蚀', value: 'erode' },
  { label: '膨胀', value: 'dilate' },
  { label: '开运算', value: 'open' },
  { label: '闭运算', value: 'close' },
  { label: '梯度', value: 'gradient' },
  { label: '顶帽', value: 'tophat' },
  { label: '黑帽', value: 'blackhat' },
] as const;

type MorphOp = (typeof OP_OPTIONS)[number]['value'];

/** op 字符串 → cv.MORPH_* 标志（erode/dilate 走独立函数，不进本表）。 */
function morphCode(cv: NonNullable<ExecutionContext['cv']>, op: MorphOp): number {
  switch (op) {
    case 'open':
      return cv.MORPH_OPEN;
    case 'close':
      return cv.MORPH_CLOSE;
    case 'gradient':
      return cv.MORPH_GRADIENT;
    case 'tophat':
      return cv.MORPH_TOPHAT;
    case 'blackhat':
      return cv.MORPH_BLACKHAT;
    case 'erode':
    case 'dilate':
      // 不会到达：调用处分支处理
      return cv.MORPH_OPEN;
  }
}

/** 参数面板字段（key 冻结不可改）。 */
const PARAM_SCHEMA: readonly ParamField[] = [
  { key: 'op', label: '操作', type: 'select', default: 'open', options: OP_OPTIONS },
  { key: 'kernelW', label: '核宽', type: 'slider', default: 3, min: 1, max: 31, step: 2, help: '奇数' },
  { key: 'kernelH', label: '核高', type: 'slider', default: 3, min: 1, max: 31, step: 2, help: '奇数' },
  { key: 'iterations', label: '迭代次数', type: 'number', default: 1, min: 1, max: 10, step: 1 },
];

/** morphology 执行器。 */
export const morphology: NodeExecutor = {
  meta: META,
  paramSchema: PARAM_SCHEMA,

  async run(ctx: ExecutionContext): Promise<NodeResult> {
    if (ctx.signal.aborted) {
      throw errCancelled();
    }
    const cv = requireCv(ctx);
    const src = requireImageMat(ctx);
    const op = selectParam<MorphOp>(ctx.params, PARAM_SCHEMA[0] as ParamField, 'open');
    const kernelW = intParam(ctx.params, 'kernelW', 3, 1, 31, true);
    const kernelH = intParam(ctx.params, 'kernelH', 3, 1, 31, true);
    const iterations = Math.round(numParam(ctx.params, 'iterations', 1, 1, 10));

    const gray = toGray8U(cv, src);
    const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(kernelW, kernelH));
    const dst = new cv.Mat();
    try {
      const anchor = new cv.Point(-1, -1);
      if (op === 'erode') {
        cv.erode(gray, dst, kernel, anchor, iterations, cv.BORDER_CONSTANT, new cv.Scalar(0));
      } else if (op === 'dilate') {
        cv.dilate(gray, dst, kernel, anchor, iterations, cv.BORDER_CONSTANT, new cv.Scalar(0));
      } else {
        cv.morphologyEx(gray, dst, morphCode(cv, op), kernel, anchor, iterations, cv.BORDER_CONSTANT, new cv.Scalar(0));
      }
      ctx.onProgress?.(1);
      return { outputs: [{ port: OUTPUT_PORT_ID, mat: ensureOutput8U(cv, dst) }] };
    } finally {
      gray.delete();
      kernel.delete();
      dst.delete();
    }
  },
};

export default morphology;
