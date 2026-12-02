/**
 * templateMatch —— 模板匹配工具块（T06，统一契约 NodeExecutor）。
 * 冻结 paramSchema（ARCHITECTURE.md 2.2）：
 *   method(select: sqdiff/ccorr/ccoeff 及 *_normed 六项, 默认 ccoeff_normed) ·
 *   threshold(slider 0-1, 0.8)
 * 额外输入端口：tmpl（id='tmpl', label='模板'）—— 唯一多输入节点。
 *
 * 输出图像 = 标注命中矩形的结果图（BGR 彩图 + 绿色矩形框）；
 * overlay = { kind:'template', matches:[{rect, score}] }（原图坐标）。
 * 语义：sqdiff 系 score=1-R；ccorr/ccoeff 系 score=R；统一为「越大越像」。
 */
import {
  ensureOutput8U,
  numParam,
  requireCv,
  requireImageMat,
  requireInputMat,
  selectParam,
  toGray8U,
  toBgr3New,
} from './internal';
import { errCancelled, errInvalidParams, errPortMismatch } from '@shared/errors';
import { OUTPUT_PORT_ID, TEMPLATE_MATCH_TMPL_PORT } from '@shared/constants';
import type { CvMat, CvModule } from '@engine/cv/cvTypes';
import type { MatchHit, TableRow } from '@shared/types';
import type {
  ExecutionContext,
  NodeExecutor,
  NodeResult,
  ParamField,
  ToolMeta,
} from '@shared/contracts/executor';

/** 工具块元信息。 */
const META: ToolMeta = {
  kind: 'templateMatch',
  title: '模板匹配',
  category: 'traditional',
  description: '在主图中滑动匹配模板，按阈值标注命中矩形，支持六种匹配度量。',
};

/** method 选项（value 冻结）。 */
const METHOD_OPTIONS = [
  { label: '平方差（越大越差）', value: 'sqdiff' },
  { label: '归一化平方差', value: 'sqdiff_normed' },
  { label: '相关匹配', value: 'ccorr' },
  { label: '归一化相关匹配', value: 'ccorr_normed' },
  { label: '相关系数', value: 'ccoeff' },
  { label: '归一化相关系数', value: 'ccoeff_normed' },
] as const;

type MatchMethod = (typeof METHOD_OPTIONS)[number]['value'];

/** method → cv.TM_* 标志。 */
function tmCode(cv: CvModule, method: MatchMethod): number {
  switch (method) {
    case 'sqdiff':
      return cv.TM_SQDIFF;
    case 'sqdiff_normed':
      return cv.TM_SQDIFF_NORMED;
    case 'ccorr':
      return cv.TM_CCORR;
    case 'ccorr_normed':
      return cv.TM_CCORR_NORMED;
    case 'ccoeff':
      return cv.TM_CCOEFF;
    case 'ccoeff_normed':
      return cv.TM_CCOEFF_NORMED;
  }
}

/** 参数面板字段（key 冻结不可改）。 */
const PARAM_SCHEMA: readonly ParamField[] = [
  { key: 'method', label: '匹配方法', type: 'select', default: 'ccoeff_normed', options: METHOD_OPTIONS },
  { key: 'threshold', label: '命中阈值', type: 'slider', default: 0.8, min: 0, max: 1, step: 0.01 },
];

/** 命中抑制的矩形 IoU 阈值（≥ 视为同一目标，保留高分者）。 */
const NMS_IOU_THRESHOLD = 0.4;

/** 结果矩阵 R → 归一化「越大越像」分数：sqdiff 系取 1-R；其余原样。 */
function scoreOf(method: MatchMethod, r: number): number {
  const normalized = method === 'sqdiff_normed' || method === 'sqdiff';
  return normalized ? 1 - r : r;
}

/** 两矩形 IoU（交并比）。 */
function rectIoU(a: MatchHit['rect'], b: MatchHit['rect']): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter === 0) {
    return 0;
  }
  const union = a.w * a.h + b.w * b.h - inter;
  return inter / union;
}

/** 贪心 IoU 抑制（分数降序逐个保留，与已保留框 IoU≥阈值 的丢弃）。 */
function dedupe(hits: MatchHit[]): MatchHit[] {
  const kept: MatchHit[] = [];
  for (const hit of hits) {
    const suppressed = kept.some((k) => rectIoU(k.rect, hit.rect) >= NMS_IOU_THRESHOLD);
    if (!suppressed) {
      kept.push(hit);
    }
  }
  return kept;
}

/** 在结果矩阵上按阈值提取命中（分数降序 + IoU 抑制）。 */
function extractHits(cv: CvModule, result: CvMat, method: MatchMethod, threshold: number): MatchHit[] {
  const data =
    result.type() === cv.CV_32F ? result.data32F : result.type() === cv.CV_64F ? result.data64F : null;
  if (!data) {
    throw errInvalidParams(`matchTemplate 结果位深异常（type=${result.type()}）`);
  }
  const cols = result.cols;
  const rows = result.rows;
  const candidates: { r: number; x: number; y: number }[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const r = data[y * cols + x];
      if (scoreOf(method, r) >= threshold) {
        candidates.push({ r, x, y });
      }
    }
  }
  if (candidates.length === 0) {
    return [];
  }
  // 分数降序 + 贪心 IoU 抑制（同目标相邻峰只留最高分）
  candidates.sort((a, b) => scoreOf(method, b.r) - scoreOf(method, a.r));
  return dedupe(
    candidates.map((p) => ({ rect: { x: p.x, y: p.y, w: 0, h: 0 }, score: scoreOf(method, p.r) })),
  );
}

/** templateMatch 执行器。 */
export const templateMatch: NodeExecutor = {
  meta: META,
  paramSchema: PARAM_SCHEMA,

  async run(ctx: ExecutionContext): Promise<NodeResult> {
    if (ctx.signal.aborted) {
      throw errCancelled();
    }
    const cv = requireCv(ctx);
    const src = requireImageMat(ctx);
    const tmpl = requireInputMat(ctx, TEMPLATE_MATCH_TMPL_PORT);
    const method = selectParam<MatchMethod>(ctx.params, PARAM_SCHEMA[0] as ParamField, 'ccoeff_normed');
    const thr = numParam(ctx.params, 'threshold', 0.8, 0, 1);

    /* —— 模板尺寸校验：模板必须严格小于主图（matchTemplate 硬约束） —— */
    const smaller =
      tmpl.rows < src.rows && tmpl.cols < src.cols
        ? { w: tmpl.cols, h: tmpl.rows }
        : null;
    if (smaller === null) {
      throw errPortMismatch(
        `模板尺寸（${tmpl.cols}×${tmpl.rows}）必须小于主图（${src.cols}×${src.rows}）`,
      );
    }

    // 双方统一灰度化（模板匹配对通道一致性敏感）
    const image = toGray8U(cv, src);
    const templ = toGray8U(cv, tmpl);
    const result = new cv.Mat();
    try {
      cv.matchTemplate(image, templ, result, tmCode(cv, method));
      const hits = extractHits(cv, result, method, thr);
      // 命中矩形宽高 = 模板尺寸（匹配窗口即模板尺寸）
      const matches: MatchHit[] = hits.map((h) => ({
        rect: { x: h.rect.x, y: h.rect.y, w: smaller.w, h: smaller.h },
        score: h.score,
      }));

      /* —— 输出图：BGR 底图 + 绿色矩形（lineType 8，thickness 2） —— */
      const canvas = toBgr3New(cv, src);
      try {
        const green = new cv.Scalar(0, 255, 0);
        for (const m of matches) {
          const tl = new cv.Point(m.rect.x, m.rect.y);
          const br = new cv.Point(m.rect.x + m.rect.w, m.rect.y + m.rect.h);
          cv.rectangle(canvas, tl, br, green, 2, cv.LINE_8, 0);
        }
        ctx.onProgress?.(1);
        const out = ensureOutput8U(cv, canvas);
        const table: TableRow[] = matches.map((m, i) => ({
          序号: i + 1,
          x: m.rect.x,
          y: m.rect.y,
          宽: m.rect.w,
          高: m.rect.h,
          置信度: Math.round(m.score * 1000) / 1000,
        }));
        return {
          outputs: [{ port: OUTPUT_PORT_ID, mat: out }],
          overlay: { kind: 'template', matches },
          table,
        };
      } finally {
        canvas.delete();
      }
    } finally {
      image.delete();
      templ.delete();
      result.delete();
    }
  },
};

export default templateMatch;
