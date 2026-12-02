/**
 * Zustand store 接口契约（★ 冻结，ARCHITECTURE.md 2.7 节）。
 * 实现位于各 feature 目录（T09–T12）与 src/shared/stores（T02）；
 * 本文件只承载接口签名，不含实现。
 */
import type {
  Annotation,
  AnnotationId,
  AppError,
  EdgeId,
  ImageAssetMeta,
  ImageId,
  LoadState,
  ModelId,
  NodeId,
  NodeKind,
  NodeParams,
  NodeRunState,
  PipelineEdge,
  PipelineGraph,
  PipelineNode,
  Point2D,
  Project,
  ProjectId,
  RectShape,
} from '../types';

/* ---------- features/projects/useProjectStore.ts ---------- */

/** 项目 store（App 挂载 init 一次；selectProject 联动其余三个 store）。 */
export interface ProjectStore {
  projects: Project[];
  currentId: ProjectId | null;
  status: LoadState;
  /** App 挂载调用一次：载列表+恢复 lastProjectId */
  init(): Promise<void>;
  createProject(name: string): Promise<Project>;
  renameProject(id: ProjectId, name: string): Promise<void>;
  /** 级联删除（二次确认由 UI ConfirmDialog 负责） */
  deleteProject(id: ProjectId): Promise<void>;
  /** 切换项目上下文：联动 imageStore.loadForProject / pipelineStore.loadForProject / annotateStore.clear */
  selectProject(id: ProjectId): Promise<void>;
  refreshStats(id: ProjectId): Promise<void>;
}

/* ---------- features/images/useImageStore.ts ---------- */

/** 图像 store（当前项目，按 createdAt 降序）。 */
export interface ImageStore {
  images: ImageAssetMeta[];
  selectedId: ImageId | null;
  status: LoadState;
  upload: { done: number; total: number; failed: number } | null;
  loadForProject(projectId: ProjectId): Promise<void>;
  /** → imageDb.importImages，进度写 upload */
  uploadFiles(files: File[] | FileList): Promise<void>;
  /** → deleteImage（级联标注），后 refreshStats */
  removeImage(id: ImageId): Promise<void>;
  selectImage(id: ImageId | null): void;
  /** 返回 objectURL；组件负责 revokeObjectURL */
  loadOriginalUrl(id: ImageId): Promise<string>;
  loadThumbUrl(id: ImageId): Promise<string>;
  /** 切项目时由 selectProject 调用 */
  clear(): void;
}

/* ---------- features/pipeline/usePipelineStore.ts ---------- */

/** 画布 store（React Flow 桥接；结构防抖 300ms 经 saveGraph 落库）。 */
export interface PipelineStore {
  nodes: PipelineNode[];
  edges: PipelineEdge[];
  viewport?: { x: number; y: number; zoom: number };
  selectedNodeId: NodeId | null;
  states: Record<NodeId, NodeRunState>;
  running: boolean;
  /** 载入项目图结构（selectProject 联动调用）；空项目给出初始引导态 */
  loadForProject(graph: PipelineGraph): void;
  /** 参数取 createDefaultParams；防抖 saveGraph */
  addNode(kind: NodeKind, position: Point2D): PipelineNode;
  updateNodePosition(id: NodeId, position: Point2D): void;
  /** 修改后置该节点及下游状态 idle */
  updateNodeParams(id: NodeId, patch: NodeParams): void;
  setNodeModel(id: NodeId, modelId: ModelId | null): void;
  /** 连线：经 validateGraph 校验，失败返回 false 并 toast 原因 */
  connect(
    source: { nodeId: NodeId; port: string },
    target: { nodeId: NodeId; port: string },
  ): boolean;
  removeEdge(id: EdgeId): void;
  /** 连带删除相邻边 */
  removeNode(id: NodeId): void;
  setNodeState(nodeId: NodeId, st: NodeRunState): void;
  setRunning(v: boolean): void;
  clear(): void;
}

/* ---------- features/annotate/useAnnotateStore.ts ---------- */

/** 标注 store（当前图像的标注；工具与草稿多边形状态）。 */
export interface AnnotateStore {
  imageId: ImageId | null;
  annotations: Annotation[];
  status: LoadState;
  tool: 'select' | 'rect' | 'polygon';
  activeLabel: string;
  draft: Point2D[];
  selectedId: AnnotationId | null;
  /** → annotationDb.listAnnotations */
  loadForImage(imageId: ImageId): Promise<void>;
  setTool(t: 'select' | 'rect' | 'polygon'): void;
  setActiveLabel(l: string): void;
  /** → saveAnnotation（label=activeLabel） */
  addRect(rect: RectShape): Promise<void>;
  startPolygon(p: Point2D): void;
  addPolygonPoint(p: Point2D): void;
  /** draft.length ≥3 才生效 */
  finishPolygon(): Promise<void>;
  cancelPolygon(): void;
  moveAnnotation(id: AnnotationId, dx: number, dy: number): Promise<void>;
  updatePolygonVertex(id: AnnotationId, vertexIndex: number, p: Point2D): Promise<void>;
  /** 后 refreshStats */
  deleteAnnotation(id: AnnotationId): Promise<void>;
  clear(): void;
}

/* ---------- shared/stores/uiStore.ts ---------- */

/** Toast 条目。 */
export interface ToastItem {
  id: string;
  message: string;
  severity: 'success' | 'info' | 'warning' | 'error';
}

/** 全局 UI store（toast / confirm / cv 与 ort 后端状态）。 */
export interface UiStore {
  toasts: ToastItem[];
  confirmState: {
    title: string;
    content?: string;
    confirmText?: string;
    destructive: boolean;
    resolve: (ok: boolean) => void;
  } | null;
  cvStatus: 'idle' | 'loading' | 'ready' | 'error';
  cvProgress: number;
  ortBackend: 'webgpu' | 'wasm' | 'uninitialized';
  toast(message: string, severity?: ToastItem['severity']): void;
  /** Promise 化确认框：resolve(true/false) */
  confirm(opts: {
    title: string;
    content?: string;
    confirmText?: string;
    destructive?: boolean;
  }): Promise<boolean>;
  setCvStatus(s: UiStore['cvStatus'], progress?: number): void;
  setOrtBackend(b: UiStore['ortBackend']): void;
}

/* ---------- shared/stores/settingsStore.ts（persist → localStorage） ---------- */

/** 应用偏好设置（persist → localStorage，唯一不入 IndexedDB 的持久化）。 */
export interface SettingsStore {
  lastProjectId: ProjectId | null;
  /** 默认 true */
  preferWebGPU: boolean;
  /** 上次使用的标注类别 */
  lastLabel: string;
  setLastProject(id: ProjectId | null): void;
  setPreferWebGPU(v: boolean): void;
  setLastLabel(l: string): void;
}

/** AppError 再导出（store 实现侧统一从本契约引用错误类型）。 */
export type { AppError };
