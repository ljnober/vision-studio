/**
 * ResultOverlay —— 结构化结果叠加层（T09 面板层）。
 *
 * 核心问题：overlay 载荷中的坐标一律为**原图像素**，而预览图是引擎生成的
 * ≤480px JPEG 缩略图，二者比例不同。
 *
 * 解法（推荐方案）：用绝对定位的 `<svg>` 覆盖在 `<img>` 之上，并把 svg 的
 * `viewBox` 设为原图像素尺寸（`0 0 origW origH`）、`preserveAspectRatio="none"`，
 * 这样 SVG 内部可以直接书写原图像素坐标，由浏览器按容器比例自动缩放，
 * 彻底免去手工计算 previewWidth/originalWidth 的缩放比。
 *
 * 三种形态：
 * - infer  → detections 画矩形框 + 类别名 + 置信度；masks 画半透明填充
 *            （0/1 掩码用 `<canvas>` 逐像素着色，canvas 内部分辨率=掩码尺寸，
 *            CSS 拉伸到与预览图重合，从而与 SVG 坐标天然对齐）；
 * - contours → contours 的 points 画多边形路径 + 面积标注；
 * - template → matches 画矩形框 + 分数。
 *
 * 颜色：按类别名哈希取色（同 annotate 侧 labelColor 的稳定哈希思路，
 * 本文件内自持实现，避免跨 feature 依赖）。
 */
import { useEffect, useRef } from 'react';
import { Box } from '@mui/material';
import type { Detection, MatchHit, PreviewPayload, SegMask } from '@shared/types';
import { OVERLAY_LABEL_COLORS } from '@shared/theme/tokens';

/** 类别配色表（按哈希稳定取色）。 */
// 类别配色迁移至 token 常量 OVERLAY_LABEL_COLORS（主题无关的数据可视化色）

/** 掩码填充透明度。 */
const MASK_ALPHA = 0.38;

/** 类别名 → 稳定颜色（字符码哈希取色）。 */
export function overlayColor(label: string): string {
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return OVERLAY_LABEL_COLORS[hash % OVERLAY_LABEL_COLORS.length];
}

/** 掩码层：把 0/1 掩码逐像素着半透明色（canvas 内部分辨率=掩码尺寸）。 */
function MaskLayer({ mask }: { mask: SegMask }): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const { width, height, data } = mask.mask;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx === null) {
      return;
    }
    const rgb = overlayColor(mask.label);
    // #rrggbb → r,g,b
    const r = parseInt(rgb.slice(1, 3), 16);
    const g = parseInt(rgb.slice(3, 5), 16);
    const b = parseInt(rgb.slice(5, 7), 16);
    const imageData = ctx.createImageData(width, height);
    for (let i = 0; i < data.length; i++) {
      if (data[i] === 0) {
        continue;
      }
      const p = i * 4;
      imageData.data[p] = r;
      imageData.data[p + 1] = g;
      imageData.data[p + 2] = b;
      imageData.data[p + 3] = Math.round(MASK_ALPHA * 255);
    }
    ctx.putImageData(imageData, 0, 0);
  }, [mask]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
      }}
    />
  );
}

/** 检测框（矩形 + 类别名 + 置信度）。 */
function renderDetection(det: Detection, strokeWidth: number, fontSize: number): JSX.Element {
  const { box } = det;
  const color = overlayColor(det.label);
  const label = `${det.label} ${det.score.toFixed(2)}`;
  return (
    <g key={`det-${det.label}-${box.x}-${box.y}-${box.w}-${box.h}`}>
      <rect
        x={box.x}
        y={box.y}
        width={box.w}
        height={box.h}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
      />
      <text
        x={box.x}
        y={Math.max(fontSize, box.y - strokeWidth)}
        fill={color}
        fontSize={fontSize}
        fontWeight={600}
        stroke='var(--vs-overlay-halo)'
        strokeWidth={strokeWidth * 0.4}
        paintOrder="stroke"
      >
        {label}
      </text>
    </g>
  );
}

/** 模板命中（矩形 + 分数）。 */
function renderMatch(hit: MatchHit, index: number, strokeWidth: number, fontSize: number): JSX.Element {
  const { rect } = hit;
  const color = overlayColor('template');
  return (
    <g key={`match-${index}`}>
      <rect
        x={rect.x}
        y={rect.y}
        width={rect.w}
        height={rect.h}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeDasharray={`${strokeWidth * 4} ${strokeWidth * 2}`}
      />
      <text
        x={rect.x}
        y={Math.max(fontSize, rect.y - strokeWidth)}
        fill={color}
        fontSize={fontSize}
        fontWeight={600}
        stroke='var(--vs-overlay-halo)'
        strokeWidth={strokeWidth * 0.4}
        paintOrder="stroke"
      >
        {hit.score.toFixed(3)}
      </text>
    </g>
  );
}

/** 轮廓命中（多边形路径 + 面积标注）。 */
function renderContour(
  contour: { points: { x: number; y: number }[]; area: number },
  index: number,
  strokeWidth: number,
  fontSize: number,
): JSX.Element | null {
  const { points } = contour;
  if (points.length < 3) {
    return null;
  }
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ') + ' Z';
  const color = overlayColor('contour');
  const anchor = points[0];
  return (
    <g key={`contour-${index}`}>
      <path d={d} fill="none" stroke={color} strokeWidth={strokeWidth} />
      <text
        x={anchor.x}
        y={Math.max(fontSize, anchor.y - strokeWidth)}
        fill={color}
        fontSize={fontSize}
        fontWeight={600}
        stroke='var(--vs-overlay-halo)'
        strokeWidth={strokeWidth * 0.4}
        paintOrder="stroke"
      >
        {`面积 ${Math.round(contour.area)}`}
      </text>
    </g>
  );
}

export interface ResultOverlayProps {
  /** 结构化叠加载荷；undefined 表示无叠加内容 */
  payload: PreviewPayload | undefined;
  /** 坐标参考系：原图像素宽 */
  originalWidth: number;
  /** 坐标参考系：原图像素高 */
  originalHeight: number;
}

/**
 * ResultOverlay：绝对定位覆盖层，需放在 position:relative 的容器内与预览图重合。
 * 载荷为空或原图尺寸非法时渲染空内容（不报错）。
 */
export default function ResultOverlay({
  payload,
  originalWidth,
  originalHeight,
}: ResultOverlayProps): JSX.Element {
  if (payload === undefined || originalWidth <= 0 || originalHeight <= 0) {
    return <Box />;
  }

  // 线宽与字号随原图尺寸自适应，保证缩放后的视觉粗细稳定
  const strokeWidth = Math.max(1, Math.round(originalWidth / 400));
  const fontSize = Math.max(12, Math.round(originalHeight / 28));

  return (
    <Box sx={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {payload.kind === 'infer' && payload.masks.map((mask, i) => <MaskLayer key={`mask-${i}`} mask={mask} />)}
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${originalWidth} ${originalHeight}`}
        preserveAspectRatio="none"
        style={{ position: 'absolute', inset: 0, overflow: 'visible' }}
      >
        {payload.kind === 'infer' &&
          payload.detections.map((det) => renderDetection(det, strokeWidth, fontSize))}
        {payload.kind === 'contours' &&
          payload.contours
            .map((c, i) => renderContour(c, i, strokeWidth, fontSize))
            .filter((el): el is JSX.Element => el !== null)}
        {payload.kind === 'template' &&
          payload.matches.map((m, i) => renderMatch(m, i, strokeWidth, fontSize))}
      </svg>
    </Box>
  );
}
