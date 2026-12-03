/**
 * AnnotateCanvas —— 标注画布（T11 交互核心）。
 * 图像渲染（objectURL → Image）+ 标注绘制（Canvas2D overlay）+
 * 交互状态机（select 终态 / rect 拖拽 / polygon 逐点）+
 * 视图变换（滚轮缩放锚定光标、空格/中键平移）+ 键盘（Delete 删除选中 / Esc 取消草稿）。
 * 坐标红线：存储与计算一律原图像素；屏幕坐标只在事件入口经 toImageCoords 逆变换。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box } from '@mui/material';
import { useShallow } from 'zustand/react/shallow';
import { blobUrl, releaseBlobUrl } from '@shared/utils/blobUrl';
import { getImageBlob } from '@persistence';
import { toAppError } from '@shared/errors';
import { useTranslation } from '@shared/i18n';
import { OVERLAY_LABEL_COLORS } from '@shared/theme/tokens';
import { useAnnotateStore } from './useAnnotateStore';
import {
  applyView,
  eventToCanvas,
  fitView,
  rectFromPoints,
  toImageCoords,
  zoomAt,
  type ViewTransform,
} from './coordinate';
import {
  drawRect,
  hitRectHandle,
  hitTestRect,
  resizeRectByHandle,
} from './shapes/RectShape';
import {
  drawPolygon,
  drawPolygonPreview,
  hitPolygonVertex,
  hitTestPolygon,
} from './shapes/PolygonShape';

/** 标注颜色哈希（label → 稳定颜色，与 Project.labels 无关的本地映射）。 */
// 类别配色迁移至 token 常量 OVERLAY_LABEL_COLORS（主题无关的数据可视化色）

/**
 * 标注画布视口底（Canvas2D fillStyle 与容器底色共用）：
 * 双主题统一走 --vs-canvas-bg（01 §6.2 要点 8）。Canvas API 不解析 var()，
 * 渲染时读 computed style 解析后的具体值；容器底色用 CSS 变量自动跟随主题。
 */
function canvasBgToken(): string {
  const parsed = getComputedStyle(document.documentElement).getPropertyValue('--vs-canvas-bg').trim();
  return parsed.length > 0 ? parsed : '#f4f6f9'; // 兜底值与 --vs-canvas-bg light 一致
}

/** label → 颜色（按字符码哈希取色，稳定可复现）。 */
export function labelColor(label: string): string {
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return OVERLAY_LABEL_COLORS[hash % OVERLAY_LABEL_COLORS.length];
}

/** 交互模式（画布本地状态机）。 */
type DragMode =
  | { kind: 'none' }
  | { kind: 'pan'; startScreen: { x: number; y: number }; startView: ViewTransform }
  | { kind: 'drawRect'; startImage: { x: number; y: number } }
  | { kind: 'moveAnnotation'; id: string; lastImage: { x: number; y: number } }
  | { kind: 'resizeRect'; id: string; anchorIndex: number }
  | { kind: 'moveVertex'; id: string; vertexIndex: number };

/** 拖拽最小像素阈值：小于此视为点击（防止误触产生微小标注/抖动移动）。 */
const DRAG_THRESHOLD_PX = 3;

export default function AnnotateCanvas(): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const viewRef = useRef<ViewTransform>({ zoom: 1, offsetX: 0, offsetY: 0 });
  const dragRef = useRef<DragMode>({ kind: 'none' });
  const dragStartScreenRef = useRef<{ x: number; y: number } | null>(null);
  const spaceDownRef = useRef(false);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [view, setView] = useState<ViewTransform>({ zoom: 1, offsetX: 0, offsetY: 0 });
  const [cursorImage, setCursorImage] = useState<{ x: number; y: number } | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const { t } = useTranslation();

  /* —— store 订阅（useShallow 减少重渲染） —— */
  const { imageId, projectId, annotations, draft, tool, selectedId, imageIds, hoveredId } =
    useAnnotateStore(
      useShallow((s) => ({
        imageId: s.imageId,
        projectId: s.projectId,
        annotations: s.annotations,
        draft: s.draft,
        tool: s.tool,
        selectedId: s.selectedId,
        imageIds: s.imageIds,
        hoveredId: s.hoveredId,
      })),
    );
  const store = useAnnotateStore;

  /** 当前图像元信息（从 store.imageIds 对应的 images 元数据缓存中查）。 */
  const imageMeta = useMemo(() => {
    void projectId;
    return store.getState().imageMetaCache[imageId ?? ''] ?? null;
  }, [imageId, projectId, store]);

  /* —— 图像加载：imageId 变化 → getImageBlob → objectURL → Image 解码 —— */
  useEffect(() => {
    let cancelled = false;
    let localUrl: string | null = null;
    if (imageId === null) {
      setObjectUrl(null);
      imageRef.current = null;
      return;
    }
    (async () => {
      try {
        const blob = await getImageBlob(imageId);
        localUrl = blobUrl(blob);
        if (cancelled) {
          releaseBlobUrl(localUrl);
          return;
        }
        const img = new Image();
        img.onload = () => {
          if (cancelled) {
            releaseBlobUrl(localUrl);
            return;
          }
          imageRef.current = img;
          setObjectUrl(localUrl);
          // 图像就绪：fit 初始视图
          const canvas = canvasRef.current;
          if (canvas !== null) {
            const fitted = fitView(canvas.clientWidth, canvas.clientHeight, img.width, img.height);
            viewRef.current = fitted;
            setView(fitted);
          }
        };
        img.onerror = () => {
          releaseBlobUrl(localUrl);
          reportUiError(t('annotate.decodeFailed'));
        };
        img.src = localUrl;
      } catch (error) {
        reportUiError(toAppError(error).message);
      }
    })();
    return () => {
      cancelled = true;
      if (localUrl !== null) {
        releaseBlobUrl(localUrl);
      }
    };
  }, [imageId, t]);

  /** 统一错误 toast（组件内不拼文案，错误消息经参数传入）。 */
  const toastError = useCallback((message: string) => {
    reportUiError(message);
  }, []);

  /* —— 渲染循环：任何状态变化重绘 —— */
  const render = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (canvas === null) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (ctx === null) {
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    // 画布底色（token：--vs-canvas-bg，随主题切换）
    ctx.fillStyle = canvasBgToken();
    ctx.fillRect(0, 0, cssW, cssH);

    const view = viewRef.current;
    if (img !== null) {
      ctx.imageSmoothingEnabled = view.zoom < 4;
      applyView(ctx, view);
      ctx.drawImage(img, 0, 0);
      // 已保存标注
      const st = useAnnotateStore.getState();
      for (const a of st.annotations) {
        const color = labelColor(a.label);
        const selected = st.selectedId === a.id;
        const hovered = (hoveredId === a.id || st.hoveredId === a.id) && !selected;
        if (a.shape.type === 'rect') {
          drawRect(ctx, a.shape, { color, zoom: view.zoom, selected, hovered });
        } else {
          drawPolygon(ctx, a.shape, { color, zoom: view.zoom, selected, hovered });
        }
      }
      // 草稿多边形预览
      if (st.draft.length > 0) {
        drawPolygonPreview(ctx, st.draft, cursorImage, {
          color: labelColor(st.activeLabel),
          zoom: view.zoom,
        });
      }
      // 矩形拖拽预览
      const drag = dragRef.current;
      if (drag.kind === 'drawRect' && dragStartScreenRef.current !== null && cursorImage !== null) {
        const preview = rectFromPoints(drag.startImage, cursorImage);
        drawRect(ctx, preview, {
          color: labelColor(st.activeLabel),
          zoom: view.zoom,
          selected: true,
          hovered: false,
        });
      }
    } else {
      // 无图占位提示（t() 调用时刻解析当前语言；重绘时机已含 imageId/objectUrl 变化）
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--vs-canvas-placeholder').trim() || '#8a93a6';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t('images.noImageSelected'), cssW / 2, cssH / 2);
    }
  }, [hoveredId, cursorImage, t]);

  /** 渲染依赖：hover/光标/视图变化都要重绘。 */
  useEffect(() => {
    render();
  }, [render, annotations, draft, selectedId, view, objectUrl, tool, imageId, hoveredId]);

  /* —— ResizeObserver：容器尺寸变化重绘 —— */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const observer = new ResizeObserver(() => render());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [render]);

  /* —— 键盘：Delete 删除选中 / Esc 取消草稿 / 空格临时平移 —— */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        spaceDownRef.current = true;
        setSpaceDown(true);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      const st = useAnnotateStore.getState();
      if (e.key === 'Escape') {
        st.cancelPolygon();
        st.select(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedId !== null) {
        void st.deleteAnnotation(st.selectedId);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        spaceDownRef.current = false;
        setSpaceDown(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  /* —— 指针事件 —— */
  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (canvas === null) {
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      const screen = eventToCanvas(e, canvas);
      const st = useAnnotateStore.getState();
      const view = viewRef.current;
      const imgPoint = toImageCoords(screen.x, screen.y, view);
      dragStartScreenRef.current = screen;

      // 空格/中键 → 平移优先
      if (spaceDownRef.current || e.button === 1) {
        dragRef.current = { kind: 'pan', startScreen: screen, startView: { ...view } };
        return;
      }
      if (e.button !== 0) {
        return;
      }
      // 工具分发
      if (st.tool === 'rect') {
        dragRef.current = { kind: 'drawRect', startImage: imgPoint };
        return;
      }
      if (st.tool === 'polygon') {
        if (st.draft.length === 0) {
          st.startPolygon(imgPoint);
        } else {
          st.addPolygonPoint(imgPoint);
        }
        return;
      }
      // select 工具：命中顶点/锚点 → 编辑；命中标注 → 选中+移动；空白 → 取消选中
      const hitAnnotation = [...st.annotations].reverse().find((a) =>
        a.shape.type === 'rect'
          ? hitTestRect(a.shape, imgPoint)
          : hitTestPolygon(a.shape.points, imgPoint),
      );
      if (hitAnnotation === undefined) {
        st.select(null);
        return;
      }
      st.select(hitAnnotation.id);
      if (hitAnnotation.shape.type === 'rect') {
        const handle = hitRectHandle(hitAnnotation.shape, imgPoint, view.zoom);
        if (handle >= 0) {
          dragRef.current = { kind: 'resizeRect', id: hitAnnotation.id, anchorIndex: handle };
          return;
        }
      } else {
        const vertex = hitPolygonVertex(hitAnnotation.shape.points, imgPoint, view.zoom);
        if (vertex >= 0) {
          dragRef.current = { kind: 'moveVertex', id: hitAnnotation.id, vertexIndex: vertex };
          return;
        }
      }
      dragRef.current = { kind: 'moveAnnotation', id: hitAnnotation.id, lastImage: imgPoint };
    },
    [],
  );

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const screen = eventToCanvas(e, canvas);
    const view = viewRef.current;
    const imgPoint = toImageCoords(screen.x, screen.y, view);
    setCursorImage(imgPoint);
    const st = useAnnotateStore.getState();
    const drag = dragRef.current;

    if (drag.kind === 'none') {
      // hover 高亮
      const hit = [...st.annotations].reverse().find((a) =>
        a.shape.type === 'rect'
          ? hitTestRect(a.shape, imgPoint)
          : hitTestPolygon(a.shape.points, imgPoint),
      );
      setHoverId(hit?.id ?? null);
      return;
    }
    if (drag.kind === 'pan') {
      const dx = screen.x - drag.startScreen.x;
      const dy = screen.y - drag.startScreen.y;
      const next = {
        zoom: drag.startView.zoom,
        offsetX: drag.startView.offsetX + dx,
        offsetY: drag.startView.offsetY + dy,
      };
      viewRef.current = next;
      setView(next);
      return;
    }
    if (drag.kind === 'drawRect') {
      // 仅重绘（预览在 render 中按 cursorImage 画）
      render();
      return;
    }
    // 小于阈值不启动编辑（防误触）
    const start = dragStartScreenRef.current;
    if (start !== null && Math.hypot(screen.x - start.x, screen.y - start.y) < DRAG_THRESHOLD_PX) {
      return;
    }
    if (drag.kind === 'moveAnnotation') {
      const dx = imgPoint.x - drag.lastImage.x;
      const dy = imgPoint.y - drag.lastImage.y;
      drag.lastImage = imgPoint;
      void st.moveAnnotation(drag.id, dx, dy);
      return;
    }
    if (drag.kind === 'resizeRect') {
      const target = st.annotations.find((a) => a.id === drag.id);
      if (target?.shape.type === 'rect') {
        const resized = resizeRectByHandle(target.shape, drag.anchorIndex, imgPoint);
        void st.moveAnnotationResize(drag.id, resized);
      }
      return;
    }
    if (drag.kind === 'moveVertex') {
      void st.updatePolygonVertex(drag.id, drag.vertexIndex, imgPoint);
    }
  }, [render]);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    canvas.releasePointerCapture(e.pointerId);
    const screen = eventToCanvas(e, canvas);
    const st = useAnnotateStore.getState();
    const drag = dragRef.current;
    const start = dragStartScreenRef.current;
    const moved =
      start !== null && Math.hypot(screen.x - start.x, screen.y - start.y) >= DRAG_THRESHOLD_PX;

    if (drag.kind === 'drawRect' && moved) {
      const imgPoint = toImageCoords(screen.x, screen.y, viewRef.current);
      const rect = rectFromPoints(drag.startImage, imgPoint);
      if (rect.w >= 1 && rect.h >= 1) {
        void st.addRect(rect);
      }
    }
    dragRef.current = { kind: 'none' };
    dragStartScreenRef.current = null;
  }, []);

  /** 滚轮缩放（锚定光标；preventDefault 阻止页面滚动）。 */
  const onWheel = useCallback((e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const screen = eventToCanvas(e, canvas);
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const next = zoomAt(viewRef.current, screen.x, screen.y, factor);
    viewRef.current = next;
    setView(next);
  }, []);

  /** 双击完成多边形（finishPolygon 内部校验 ≥3 点）。 */
  const onDoubleClick = useCallback(() => {
    const st = useAnnotateStore.getState();
    if (st.draft.length > 0) {
      void st.finishPolygon();
    }
  }, []);

  /** 光标样式。 */
  const cursorStyle = useMemo(() => {
    if (spaceDown) {
      return 'grab';
    }
    if (tool === 'rect' || tool === 'polygon') {
      return 'crosshair';
    }
    return hoverId !== null ? 'move' : 'default';
  }, [spaceDown, tool, hoverId]);

  void imageMeta;
  void imageIds;
  void toastError;
  void projectId;

  return (
    <Box
      sx={{
        flex: 1,
        minWidth: 0,
        position: 'relative',
        bgcolor: 'var(--vs-canvas-bg)',
        overflow: 'hidden',
      }}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
        style={{ width: '100%', height: '100%', display: 'block', cursor: cursorStyle, touchAction: 'none' }}
      />
    </Box>
  );
}

/** 组件级错误 toast 辅助（文案由调用方传入，本函数只做转发）。 */
function reportUiError(message: string): void {
  // 动态引用避免循环依赖 uiStore（仅函数引用，无 hook 违规）
  import('@shared/stores/uiStore').then(({ useUiStore }) => {
    useUiStore.getState().toast(message, 'error');
  });
}
