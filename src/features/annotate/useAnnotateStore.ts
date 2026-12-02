/**
 * 标注 store（T11，签名以冻结契约 shared/contracts/stores.ts 的 AnnotateStore 为准）。
 * 职责：当前图像的标注加载/新增/编辑/删除/导出辅助 + 工具与草稿状态。
 * 红线：组件禁止直接触碰 IndexedDB——本 store 是唯一经 @persistence 访问标注数据的入口；
 * 草稿多边形顶点与运行状态（hover/变换）由组件本地状态承载，不进全局 store。
 */
import { create } from 'zustand';
import {
  deleteAnnotation as dbDeleteAnnotation,
  getImageBlob,
  getProject,
  listAnnotations,
  listImageAssets,
  saveAnnotation,
} from '@persistence';
import { toAppError } from '@shared/errors';
import { MESSAGES } from '@shared/constants/messages';
import { newId, nowIso } from '@shared/utils/id';
import { useUiStore } from '@shared/stores/uiStore';
import type {
  Annotation,
  AnnotationId,
  ImageAssetMeta,
  ImageId,
  Point2D,
  ProjectId,
  RectShape,
} from '@shared/types';
import type { AnnotateStore } from '@shared/contracts/stores';

/** 多边形最少顶点数（架构冻结：draft.length ≥3 才生效）。 */
const MIN_POLYGON_POINTS = 3;

/** 附加状态（契约外，组件级辅助字段）。 */
export interface AnnotateExtraState {
  /** 当前项目 id（resetForProject 注入；页面空态判定） */
  projectId: ProjectId | null;
  /** 当前项目名（页面标题/导出文件名用；resetForProject 时随项目拉取） */
  projectName: string | null;
  /** 项目标注类别表（LabelBar 渲染；P0 项目恒为 ['目标']） */
  labels: string[];
  /** 当前项目图像 id 序列（createdAt 降序，与图像源页一致） */
  imageIds: ImageId[];
  /** 图像元数据缓存（imageId → meta，reloadImages 时刷新；画布读尺寸用） */
  imageMetaCache: Record<ImageId, ImageAssetMeta>;
  /** 列表 hover 的标注 id（画布同步高亮；null=无） */
  hoveredId: AnnotationId | null;
  /** 列表 hover 联动入口 */
  setHoveredId(id: AnnotationId | null): void;
  /** 切项目上下文（projectStore.selectProject 联动调用；无 projectStore 时页面挂载兜底） */
  resetForProject(projectId: ProjectId | null): void;
  /** 重拉当前项目图像序列（导入图像后由外部触发刷新） */
  reloadImages(): Promise<void>;
  /** 选中标注（画布与列表双向联动入口） */
  select(id: AnnotationId | null): void;
  /** 矩形四角锚点缩放（画布 resizeRect 拖拽专用：以新矩形整体覆盖） */
  moveAnnotationResize(id: AnnotationId, next: RectShape): Promise<void>;
  /** 上一张/下一张导航：delta=-1/+1；越界静默忽略 */
  navigate(delta: number): Promise<void>;
  /** 导出辅助：聚合当前项目全部图像与标注（失败抛 AppError） */
  collectExport(): Promise<{ meta: ImageAssetMeta; annotations: Annotation[] }[]>;
  /** 按图取原图 Blob（导出 COCO 用 / P1 占位），失败抛 AppError */
  exportImageBlob(imageId: ImageId): Promise<Blob>;
  /** 取消当前所有进行中操作（切页/切项目前的静默收尾） */
  cancelAll(): void;
}

/**
 * useAnnotateStore —— 当前图像标注状态。
 * loadForImage：切图时加载该图全部标注（createdAt 升序）；
 * addRect/addPolygonPoint/finishPolygon/...：绘制与编辑动作，落库经 @persistence；
 * collectExport：JSON 导出辅助（按项目聚合全图标注，与画布解耦）。
 */
export const useAnnotateStore = create<AnnotateStore & AnnotateExtraState>()((set, get) => ({
  imageId: null,
  projectId: null,
  annotations: [],
  status: 'idle',
  tool: 'select',
  activeLabel: '目标',
  draft: [],
  selectedId: null,
  imageIds: [],
  projectName: null,
  labels: [],
  imageMetaCache: {},
  hoveredId: null,
  exportRunning: false,

  /** 切项目上下文：清空图像序列与当前标注（由 projectStore.selectProject 联动调用）。 */
  resetForProject: (projectId: ProjectId | null) => {
    set({
      projectId,
      projectName: null,
      labels: [],
      imageIds: [],
      imageMetaCache: {},
      imageId: null,
      annotations: [],
      status: projectId === null ? 'idle' : 'ready',
      tool: 'select',
      draft: [],
      selectedId: null,
    });
    if (projectId !== null) {
      // 拉项目详情（名称/labels）+ 图像序列（失败静默：列表页会再次提供入口）
      void (async () => {
        try {
          const project = await getProject(projectId);
          if (project !== undefined) {
            set({ projectName: project.name, labels: project.labels });
          }
        } catch {
          /* 详情失败不阻塞标注主流程 */
        }
      })();
      get().reloadImages().catch(() => {
        /* 已 catch：保持 ready 空态 */
      });
    }
  },

  /** 重拉当前项目图像序列（导入图像后由外部触发刷新）。 */
  reloadImages: async () => {
    const projectId = get().projectId;
    if (projectId === null) {
      return;
    }
    try {
      const metas = await listImageAssets(projectId);
      const imageIds = metas.map((m) => m.id);
      const cache: Record<ImageId, ImageAssetMeta> = {};
      for (const m of metas) {
        cache[m.id] = m;
      }
      const prev = get().imageId;
      set({
        imageIds,
        imageMetaCache: cache,
        // 当前图被删除时自动落回首张
        imageId: prev !== null && imageIds.includes(prev) ? prev : (imageIds[0] ?? null),
      });
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  loadForImage: async (imageId: ImageId) => {
    const projectId = get().projectId;
    if (projectId === null) {
      return;
    }
    set({ status: 'loading', selectedId: null, draft: [] });
    try {
      const items = await listAnnotations(projectId, imageId);
      set({ imageId, annotations: items, status: 'ready' });
    } catch (error) {
      set({ status: 'error' });
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  setTool: (t) => {
    set({ tool: t, draft: [] });
  },

  setActiveLabel: (l) => {
    set({ activeLabel: l });
  },

  addRect: async (rect: RectShape) => {
    const { projectId, imageId, activeLabel, annotations } = get();
    if (projectId === null || imageId === null) {
      useUiStore.getState().toast(MESSAGES.PROJECT_NOT_SELECTED, 'warning');
      return;
    }
    // 防御：极小拖拽（误触）不落库
    if (rect.w < 1 || rect.h < 1) {
      return;
    }
    const annotation: Annotation = {
      id: newId(),
      projectId,
      imageId,
      label: activeLabel,
      createdAt: nowIso(),
      shape: { type: 'rect', x: rect.x, y: rect.y, w: rect.w, h: rect.h },
    };
    set({ annotations: [...annotations, annotation] });
    try {
      await saveAnnotation(annotation);
    } catch (error) {
      // 回滚内存态，保持与持久层一致
      set({ annotations: get().annotations.filter((a) => a.id !== annotation.id) });
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  startPolygon: (p: Point2D) => {
    set({ draft: [p], selectedId: null });
  },

  addPolygonPoint: (p: Point2D) => {
    set((s) => ({ draft: [...s.draft, p] }));
  },

  finishPolygon: async () => {
    const { projectId, imageId, activeLabel, draft, annotations } = get();
    if (draft.length < MIN_POLYGON_POINTS) {
      useUiStore.getState().toast(MESSAGES.ANNOTATION_MIN_POINTS, 'warning');
      return;
    }
    if (projectId === null || imageId === null) {
      useUiStore.getState().toast(MESSAGES.PROJECT_NOT_SELECTED, 'warning');
      return;
    }
    const annotation: Annotation = {
      id: newId(),
      projectId,
      imageId,
      label: activeLabel,
      createdAt: nowIso(),
      shape: { type: 'polygon', points: draft },
    };
    set({ draft: [], annotations: [...annotations, annotation] });
    try {
      await saveAnnotation(annotation);
    } catch (error) {
      set({ annotations: get().annotations.filter((a) => a.id !== annotation.id) });
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  cancelPolygon: () => {
    set({ draft: [] });
  },

  moveAnnotation: async (id: AnnotationId, dx: number, dy: number) => {
    const target = get().annotations.find((a) => a.id === id);
    if (target === undefined) {
      return;
    }
    const moved: Annotation =
      target.shape.type === 'rect'
        ? { ...target, shape: { ...target.shape, x: target.shape.x + dx, y: target.shape.y + dy } }
        : {
            ...target,
            shape: {
              ...target.shape,
              points: target.shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
            },
          };
    applyAndPersist(set, get, moved);
  },
  /**
   * 矩形四角锚点缩放（画布 resizeRect 拖拽专用）：直接以新矩形整体覆盖。
   * 与 moveAnnotation 分开命名，避免「增量位移」与「绝对形状」语义混淆。
   */
  moveAnnotationResize: async (id: AnnotationId, next: RectShape) => {
    const target = get().annotations.find((a) => a.id === id);
    if (target === undefined || target.shape.type !== 'rect') {
      return;
    }
    applyAndPersist(set, get, { ...target, shape: { ...target.shape, ...next } });
  },

  updatePolygonVertex: async (id: AnnotationId, vertexIndex: number, p: Point2D) => {
    const target = get().annotations.find((a) => a.id === id);
    if (target === undefined || target.shape.type !== 'polygon') {
      return;
    }
    if (vertexIndex < 0 || vertexIndex >= target.shape.points.length) {
      return;
    }
    const points = target.shape.points.map((old, i) => (i === vertexIndex ? p : old));
    applyAndPersist(set, get, { ...target, shape: { ...target.shape, points } });
  },

  deleteAnnotation: async (id: AnnotationId) => {
    const prev = get().annotations;
    set({ annotations: prev.filter((a) => a.id !== id), selectedId: null });
    try {
      await dbDeleteAnnotation(id);
      useUiStore.getState().toast(MESSAGES.ANNOTATION_DELETED, 'success');
    } catch (error) {
      set({ annotations: prev });
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  select: (id: AnnotationId | null) => {
    set({ selectedId: id });
  },

  /** 列表 hover 联动（契约外辅助）：画布对应标注加 hover 高亮。 */
  setHoveredId: (id: AnnotationId | null) => {
    set({ hoveredId: id });
  },

  clear: () => {
    set({
      imageId: null,
      annotations: [],
      status: 'idle',
      tool: 'select',
      draft: [],
      selectedId: null,
    });
  },

  /**
   * 导出辅助：聚合当前项目全部图像与标注，按 images 顺序返回。
   * 失败抛 AppError（调用方 toast）。图像 Blob 取回仅用于计算 width/height 兜底
   * （正常路径 meta.width/height 已足够，不解码像素）。
   */
  collectExport: async () => {
    const projectId = get().projectId;
    if (projectId === null) {
      throw toAppError(MESSAGES.PROJECT_NOT_SELECTED);
    }
    const { listAnnotations: listAll } = await import('@persistence');
    const metas = await listImageAssets(projectId);
    const all = await listAll(projectId);
    const byImage = new Map<ImageId, Annotation[]>();
    for (const a of all) {
      const list = byImage.get(a.imageId);
      if (list === undefined) {
        byImage.set(a.imageId, [a]);
      } else {
        list.push(a);
      }
    }
    return metas.map((meta) => ({ meta, annotations: byImage.get(meta.id) ?? [] }));
  },

  /** 按图取原图 Blob（导出 COCO 用 / P1 占位），失败抛 AppError。 */
  exportImageBlob: async (imageId: ImageId): Promise<Blob> => {
    try {
      return await getImageBlob(imageId);
    } catch (error) {
      throw toAppError(error);
    }
  },

  /** 上一张/下一张导航：越界静默忽略；切图后拉取该图标注。 */
  navigate: async (delta: number): Promise<void> => {
    const { imageIds, imageId } = get();
    if (imageIds.length === 0) {
      return;
    }
    const index = imageId !== null ? imageIds.indexOf(imageId) : -1;
    const next = index + delta;
    if (next < 0 || next >= imageIds.length) {
      return;
    }
    set({ imageId: imageIds[next] });
    await get().loadForImage(imageIds[next]);
  },

  /** 取消当前所有进行中操作（切页/切项目前的静默收尾）。 */
  cancelAll: (): void => {
    set({ draft: [] });
  },
}));

/** 通用「更新内存 + 持久化 + 失败回滚」辅助（move/updateVertex/resize 共用）。 */
function applyAndPersist(
  set: (
    partial:
      | Partial<AnnotateStore & AnnotateExtraState>
      | ((s: AnnotateStore & AnnotateExtraState) => Partial<AnnotateStore & AnnotateExtraState>),
  ) => void,
  get: () => AnnotateStore & AnnotateExtraState,
  updated: Annotation,
): void {
  const prev = get().annotations;
  set({ annotations: prev.map((a) => (a.id === updated.id ? updated : a)) });
  void saveAnnotation(updated).catch((error: unknown) => {
    set({ annotations: prev });
    useUiStore.getState().toast(toAppError(error).message, 'error');
  });
}
