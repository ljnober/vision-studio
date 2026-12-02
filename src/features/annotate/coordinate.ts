/**
 * coordinate.ts —— 标注画布坐标变换（T11，架构第 6 章第 5 条冻结约定）。
 * 存储与计算一律「原图像素坐标」（原点左上、y 向下、浮点）；
 * 渲染：ctx.setTransform(zoom,0,0,zoom,offsetX,offsetY) 后直接按原图坐标绘制；
 * 事件：getBoundingClientRect() 取屏幕坐标后经 toImageCoords 逆变换还原原图坐标。
 * 本模块是屏幕↔图像双向换算的唯一来源，禁止组件内散落换算公式。
 */

import type { Point2D } from '@shared/types';

/** 画布视图变换（zoom + 平移偏移，单位：屏幕像素）。 */
export interface ViewTransform {
  /** 缩放倍数（1=原图 1px 屏显 1px） */
  zoom: number;
  /** 平移偏移 x（屏幕像素） */
  offsetX: number;
  /** 平移偏移 y（屏幕像素） */
  offsetY: number;
}

/** 初始视图：缩放 1、无平移。 */
export const IDENTITY_VIEW: ViewTransform = { zoom: 1, offsetX: 0, offsetY: 0 };

/** 视图变换的 Canvas2D 矩阵应用（setTransform 三参版本）。 */
export function applyView(ctx: CanvasRenderingContext2D, view: ViewTransform): void {
  ctx.setTransform(view.zoom, 0, 0, view.zoom, view.offsetX, view.offsetY);
}

/** 缩放限制（滚轮缩放夹取范围）。 */
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 20;

/**
 * 屏幕坐标（CSS 像素，画布左上为原点）→ 原图坐标。
 * 逆变换：img = (screen - offset) / zoom。
 */
export function toImageCoords(
  screenX: number,
  screenY: number,
  view: ViewTransform,
): Point2D {
  return {
    x: (screenX - view.offsetX) / view.zoom,
    y: (screenY - view.offsetY) / view.zoom,
  };
}

/**
 * 原图坐标 → 屏幕坐标（CSS 像素）。正变换：screen = img * zoom + offset。
 */
export function toScreenCoords(p: Point2D, view: ViewTransform): Point2D {
  return { x: p.x * view.zoom + view.offsetX, y: p.y * view.zoom + view.offsetY };
}

/**
 * 以画布内锚点（屏幕坐标）为中心缩放：缩放前后锚点指向的图像点保持不动。
 * 返回新 ViewTransform；zoom 夹取 [MIN_ZOOM, MAX_ZOOM]。
 */
export function zoomAt(view: ViewTransform, anchorX: number, anchorY: number, factor: number): ViewTransform {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
  // 保持锚点不动：offset' = anchor - (anchor - offset) * zoom'/zoom
  const scale = zoom / view.zoom;
  return {
    zoom,
    offsetX: anchorX - (anchorX - view.offsetX) * scale,
    offsetY: anchorY - (anchorY - view.offsetY) * scale,
  };
}

/**
 * 计算「图像完整显示在画布内」的初始视图（fit 模式）：留 16px 边距，居中。
 * canvasW/canvasH 为画布 CSS 尺寸；imgW/imgH 为原图尺寸。
 */
export function fitView(
  canvasW: number,
  canvasH: number,
  imgW: number,
  imgH: number,
): ViewTransform {
  if (imgW <= 0 || imgH <= 0 || canvasW <= 0 || canvasH <= 0) {
    return { ...IDENTITY_VIEW };
  }
  const margin = 16;
  const zoom = Math.min(
    MAX_ZOOM,
    Math.max(MIN_ZOOM, Math.min((canvasW - margin * 2) / imgW, (canvasH - margin * 2) / imgH)),
  );
  return {
    zoom,
    offsetX: (canvasW - imgW * zoom) / 2,
    offsetY: (canvasH - imgH * zoom) / 2,
  };
}

/** 矩形拖拽起点→当前点归一化为 {x,y,w,h}（支持反向拖拽，w/h 恒为正）。 */
export function rectFromPoints(start: Point2D, current: Point2D) {
  return {
    x: Math.min(start.x, current.x),
    y: Math.min(start.y, current.y),
    w: Math.abs(current.x - start.x),
    h: Math.abs(current.y - start.y),
  };
}

/**
 * 命中测试：点是否在矩形内（含边界，容差 pad 为原图像素）。
 */
export function hitRect(
  r: { x: number; y: number; w: number; h: number },
  p: Point2D,
  pad = 0,
): boolean {
  return p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;
}

/**
 * 命中测试：点到多边形内部（射线法）或边上（距离 ≤ tolerance）。
 * tolerance 为原图像素。
 */
export function hitPolygon(
  points: readonly Point2D[],
  p: Point2D,
  tolerance = 4,
): boolean {
  if (points.length < 3) {
    return false;
  }
  // 先查边距离（优先级高，容忍细长多边形）
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (distanceToSegment(p, a, b) <= tolerance) {
      return true;
    }
  }
  // 射线法判内部
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i].x;
    const yi = points[i].y;
    const xj = points[j].x;
    const yj = points[j].y;
    const intersect =
      yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

/** 点到线段的最短距离（原图像素）。 */
export function distanceToSegment(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  // t 投影参数夹取 [0,1]
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 命中测试：点是否落在多边形顶点锚点附近（返回顶点下标，未命中 -1）。 */
export function hitVertex(points: readonly Point2D[], p: Point2D, tolerance: number): number {
  for (let i = 0; i < points.length; i++) {
    if (Math.hypot(points[i].x - p.x, points[i].y - p.y) <= tolerance) {
      return i;
    }
  }
  return -1;
}

/** 屏幕坐标 → 画布本地坐标（考虑 devicePixelRatio 无关，仅 CSS 像素）。 */
export function eventToCanvas(e: { clientX: number; clientY: number }, canvas: HTMLCanvasElement): Point2D {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}
