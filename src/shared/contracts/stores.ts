/**
 * Zustand store 接口契约（★ 冻结，ARCHITECTURE.md 2.7 节）。
 * 实现位于各 feature 目录（T09–T12）与 src/shared/stores（T02）；
 * 本文件只承载接口签名，不含实现。
 *
 * ── 契约版本 v1.1（QA 回归后修订，主理人批准）────────────────────────────
 * 本文件整体冻结，仅 PipelineStore 做了一处**修改**与一处**新增**：
 * 1) 【修改】PipelineStore.loadForProject(graph: PipelineGraph): void
 *    → loadForProject(graph: PipelineGraph, projectId: ProjectId): void
 *    理由：画布归属项目是一等概念（QA 架构性问题 #1）。落库目标若取自
 *    settingsStore.lastProjectId（偏好而非归属），切项目瞬间会发生
 *    「A 的图被写进 B」的跨项目串写。归属由载入入口显式传入并由 store 持有。
 * 2) 【新增】PipelineStore.projectId / runningImageId / setRunningImageId
 *    理由：① 归属项目的对外可观察形态；② runningImageId 为本次运行的输入图像 id，
 *    是 overlay 坐标参考系的唯一权威来源（overlay 坐标是引擎对那次输入图生成的
 *    原图像素坐标，不可改用「当前选中图像」的尺寸）。
 * 其余接口成员一字未改；其他契约文件（types/constants/executor/engine/
 * workerProtocol/persistence）保持冻结不变。
 * ─────────────────────────────────────────────────────────────────────────
 * ── 契约版本 v1.2（i18n/双主题增补，主理人批准，02-ux-i18n-spec.md §2.5）─────
 * 本文件整体冻结，仅 SettingsStore 做了**纯增补**（只加不改）：
 * 1) 【新增】SettingsStore.locale / themeMode（数据字段，persist 到 localStorage v2）
 * 2) 【新增】SettingsStore.setLocale / setThemeMode（action）
 * 理由：界面语言与主题模式是用户偏好，归属 settingsStore 持久化（U2：偏好持久）；
 * 类型自 @shared/i18n/types 引入（仅类型，编译期擦除，无运行时环）。
 * 其余接口成员一字未改。
 * ─────────────────────────────────────────────────────────────────────────
 * ── 契约版本 v1.3（图像源实体增量，主理人批准）────────────────────────────
 * 【新增】ImageSourceStore 接口；PipelineStore.inputSourceId / inputImageId / setRunInput
 * 【修改】ImageStore.uploadFiles(files, sourceId?) 增加可选目标源参数
 * 【不变】其余全部接口成员签名；仅 ProjectStore.selectProject /
 *         PipelineStore.loadForProject / setRunning 增加行为注记（不改签名）。
 * ─────────────────────────────────────────────────────────────────────────
 * ── 契约版本 v1.5（子图增量，主理人批准）────────────────────────────────
 * 【新增】PipelineStore.subgraphs / activeSubgraphId
 * 【修改】PipelineStore.connect 增加行为注记（签名不变）：跨层连线返回 false 并 toast。
 * 【修改】PipelineStore.loadForProject / clear 行为注记（签名不变）：子图元数据与编辑层随之复位。
 * 【不变】其余全部接口成员签名。
 * ─────────────────────────────────────────────────────────────────────────
 */
import type {
  Annotation,
  AnnotationId,
  AppError,
  EdgeId,
  ImageAssetMeta,
  ImageId,
  ImageSource,
  ImageSourceId,
  ImageSourceKind,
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
  SubgraphMeta,
} from '../types';
import type { Locale, ThemeMode } from '@shared/i18n/types';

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
  /**
   * 切换项目上下文：联动 imageStore.loadForProject /
   * pipelineStore.loadForProject(graph, id)（v1.1：传入归属项目 id）/ annotateStore.clear
   * v1.3 行为注记（签名不变）：额外联动 useSourceStore.loadForProject(id)。
   */
  selectProject(id: ProjectId): Promise<void>;
  refreshStats(id: ProjectId): Promise<void>;
}

/* ---------- features/images/useSourceStore.ts ---------- */

/** 图像源 store（v1.3 新增；当前项目的源列表与当前选中源）。 */
export interface ImageSourceStore {
  sources: ImageSource[];
  currentSourceId: ImageSourceId | null;
  status: LoadState;
  /** 项目切换时由 selectProject 调用；载入源列表并自动选中默认源 */
  loadForProject(projectId: ProjectId): Promise<void>;
  createSource(name: string, kind: ImageSourceKind): Promise<ImageSource>;
  renameSource(id: ImageSourceId, name: string): Promise<void>;
  /** 二次确认 + 级联；命中当前选中源时清图片选中态与运行输入 */
  deleteSource(id: ImageSourceId): Promise<void>;
  selectSource(id: ImageSourceId | null): void;
  clear(): void;
}

/* ---------- features/images/useImageStore.ts ---------- */

/** 图像 store（当前项目，按 createdAt 降序）。 */
export interface ImageStore {
  images: ImageAssetMeta[];
  selectedId: ImageId | null;
  status: LoadState;
  upload: { done: number; total: number; failed: number } | null;
  loadForProject(projectId: ProjectId): Promise<void>;
  /** → imageDb.importImages，进度写 upload；v1.3：第二参数指定目标源，省略时落项目默认源 */
  uploadFiles(files: File[] | FileList, sourceId?: ImageSourceId): Promise<void>;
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
  /**
   * 画布归属项目 id（v1.1 新增）：落库目标项目的唯一依据。
   * null = 画布未绑定项目（引导态，编辑不落库）。
   */
  projectId: ProjectId | null;
  /**
   * 本次运行的输入图像 id（v1.1 新增）：overlay 坐标参考系的权威来源。
   * overlay 坐标是引擎对「那次运行所用图」生成的原图像素坐标，
   * 不得改用当前选中图像的尺寸（切换选中图后参考系会漂移）。
   */
  runningImageId: ImageId | null;
  /** 【v1.3 新增】显式运行输入：图像源 id（null = 未显式选源）。 */
  inputSourceId: ImageSourceId | null;
  /** 【v1.3 新增】显式运行输入：图像 id（null = 未显式选图）。 */
  inputImageId: ImageId | null;
  /** 【v1.5 新增】子图元数据表；空数组 = 无子图。 */
  subgraphs: SubgraphMeta[];
  /** 【v1.5 新增】当前编辑层：null = 主图；否则为子图锚点 id（= SubgraphMeta.id）。 */
  activeSubgraphId: NodeId | null;
  /** 【v1.3 新增】成对设置显式运行输入（仅选源时 imageId 传 null）。 */
  setRunInput(sourceId: ImageSourceId | null, imageId: ImageId | null): void;
  /**
   * 载入项目图结构（selectProject 联动调用）；空项目给出初始引导态。
   * v1.1：第二参数为画布归属项目 id，载入时写入 store.projectId。
   * v1.3 行为注记（签名不变）：载入时把 inputSourceId / inputImageId 复位为 null。
   */
  loadForProject(graph: PipelineGraph, projectId: ProjectId): void;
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
  /** v1.3 行为注记（签名不变）：setRunning(true) 快照优先 inputImageId，未显式选时回退 imageStore.selectedId。 */
  setRunning(v: boolean): void;
  /** 显式设置本次运行的输入图像 id（v1.1 新增；setRunning(true) 已自动快照当前选中图） */
  setRunningImageId(id: ImageId | null): void;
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
  /** 界面语言（v1.2 新增）。缺省 'zh-CN'。 */
  locale: Locale;
  /** 主题模式（v1.2 新增）。缺省 'light'；'system' 类型保留，UI 本期不暴露。 */
  themeMode: ThemeMode;
  setLastProject(id: ProjectId | null): void;
  setPreferWebGPU(v: boolean): void;
  setLastLabel(l: string): void;
  /** 切换界面语言（v1.2 新增）。 */
  setLocale(l: Locale): void;
  /** 切换主题模式（v1.2 新增）。 */
  setThemeMode(m: ThemeMode): void;
}

/** AppError 再导出（store 实现侧统一从本契约引用错误类型）。 */
export type { AppError };
