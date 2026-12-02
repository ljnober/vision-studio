/**
 * contour —— 轮廓分析工具块（T06，统一契约 NodeExecutor）。
 * 冻结 paramSchema（ARCHITECTURE.md 2.2）：
 *   mode(select: external/list, 默认 external) · minArea(slider 0-5000, 100) ·
 *   drawContours(switch, true)
 * 输出图像 = 绘制了轮廓的彩色图（BGR，绿色轮廓 + 青色包围盒）；
 * table 列冻结为 ['序号','面积','周长','x','y','宽','高','质心x','质心y']；
 * overlay = { kind:'contours', contours:[{points, area, bbox}] }。
 */
import {
  ensureOutput8U,
  numParam,
  requireCv,
  requireImageMat,
  selectParam,
  toGray8U,
  toBgr3New,
} from './internal';
import { errCancelled } from '@shared/errors';
import { OUTPUT_PORT_ID } from '@shared/constants';
import type { CvMat } from '@engine/cv/cvTypes';
import type { ContourHit, TableRow } from '@shared/types';
import type {
  ExecutionContext,
  NodeExecutor,
  NodeResult,
  ParamField,
  ToolMeta,
} from '@shared/contracts/executor';

/** 工具块元信息。 */
const META: ToolMeta = {
  kind: 'contour',
  title: '轮廓分析',
  category: 'traditional',
  description: '提取二值/灰度图轮廓，输出面积/周长/包围盒/质心表格与叠加轮廓图。',
};

/** mode 选项（value 冻结）。 */
const MODE_OPTIONS = [
  { label: '仅外轮廓', value: 'external' },
  { label: '全部轮廓', value: 'list' },
] as const;

type ContourMode = (typeof MODE_OPTIONS)[number]['value'];

/** 参数面板字段（key 冻结不可改）。 */
const PARAM_SCHEMA: readonly ParamField[] = [
  { key: 'mode', label: '轮廓模式', type: 'select', default: 'external', options: MODE_OPTIONS },
  { key: 'minArea', label: '最小面积', type: 'slider', default: 100, min: 0, max: 5000, step: 1, help: '小于该面积的轮廓被过滤' },
  { key: 'drawContours', label: '绘制轮廓', type: 'switch', default: true },
];

/** 轮廓点取整（读 data32S 视图，不分配新 Mat）。 */
function roundPoints(contour: CvMat): { x: number; y: number }[] {
  const n = contour.data32S.length / 2;
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    points.push({ x: Math.round(contour.data32S[i * 2]), y: Math.round(contour.data32S[i * 2 + 1]) });
  }
  return points;
}

/** contour 执行器。 */
export const contour: NodeExecutor = {
  meta: META,
  paramSchema: PARAM_SCHEMA,

  async run(ctx: ExecutionContext): Promise<NodeResult> {
    if (ctx.signal.aborted) {
      throw errCancelled();
    }
    const cv = requireCv(ctx);
    const src = requireImageMat(ctx);
    const mode = selectParam<ContourMode>(ctx.params, PARAM_SCHEMA[0] as ParamField, 'external');
    const minArea = numParam(ctx.params, 'minArea', 100, 0, 5000);
    const draw = ctx.params['drawContours'] === false ? false : true;

    const gray = toGray8U(cv, src);
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    try {
      // RETR_EXTERNAL=0 只取最外层；RETR_LIST=1 全部轮廓（平铺，无层级）；CHAIN_APPROX_SIMPLE 压缩水平/垂直/对角段
      cv.findContours(
        gray,
        contours,
        hierarchy,
        mode === 'external' ? cv.RETR_EXTERNAL : cv.RETR_LIST,
        cv.CHAIN_APPROX_SIMPLE,
        new cv.Point(0, 0),
      );

      const hits: ContourHit[] = [];
      const rows: TableRow[] = [];
      for (let i = 0; i < contours.size(); i++) {
        const c = contours.get(i);
        try {
          const area = cv.contourArea(c, false);
          if (area < minArea) {
            continue;
          }
          const perimeter = cv.arcLength(c, true);
          const rect = cv.boundingRect(c);
          const m = cv.moments(c, false);
          const centroid =
            m.m00 !== 0 ? { x: m.m10 / m.m00, y: m.m01 / m.m00 } : { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
          hits.push({
            points: roundPoints(c),
            area,
            bbox: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
          });
          rows.push({
            序号: rows.length + 1,
            面积: Math.round(area * 100) / 100,
            周长: Math.round(perimeter * 100) / 100,
            x: rect.x,
            y: rect.y,
            宽: rect.width,
            高: rect.height,
            质心x: Math.round(centroid.x * 100) / 100,
            质心y: Math.round(centroid.y * 100) / 100,
          });
        } finally {
          c.delete();
        }
      }

      /* —— 输出图：BGR 底图，绿色轮廓 + 青色包围盒 —— */
      const canvas = toBgr3New(cv, src);
      try {
        if (draw && hits.length > 0) {
          const green = new cv.Scalar(0, 255, 0);
          const cyan = new cv.Scalar(255, 255, 0);
          // 把过滤后命中的轮廓一次性画出：先重建 MatVector（copyTo 不转移所有权）
          const hitsVec = new cv.MatVector();
          try {
            for (const h of hits) {
              const flat = new cv.Mat(h.points.length, 1, cv.CV_32SC2);
              // 直接写入 data32S 视图，避免 matFromArray 的 JS 数组开销
              const view = flat.data32S;
              for (let i = 0; i < h.points.length; i++) {
                view[i * 2] = h.points[i].x;
                view[i * 2 + 1] = h.points[i].y;
              }
              hitsVec.push_back(flat);
              flat.delete();
            }
            cv.drawContours(canvas, hitsVec, -1, green, 2, cv.LINE_8);
          } finally {
            hitsVec.delete();
          }
          for (const h of hits) {
            cv.rectangle(
              canvas,
              new cv.Point(h.bbox.x, h.bbox.y),
              new cv.Point(h.bbox.x + h.bbox.w, h.bbox.y + h.bbox.h),
              cyan,
              1,
              cv.LINE_8,
              0,
            );
          }
        }
        ctx.onProgress?.(1);
        return {
          outputs: [{ port: OUTPUT_PORT_ID, mat: ensureOutput8U(cv, canvas) }],
          overlay: { kind: 'contours', contours: hits },
          table: rows,
        };
      } finally {
        canvas.delete();
      }
    } finally {
      gray.delete();
      contours.delete();
      hierarchy.delete();
    }
  },
};

export default contour;
