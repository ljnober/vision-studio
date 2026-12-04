/**
 * VisionStudio 核心领域类型（★ 冻结契约，与 ARCHITECTURE.md 2.1 节逐字段一致）。
 * 禁止在本文件内增删改任何字段；如需修订必须经架构师回传后版本化。
 *
 * ── 契约版本 v1.3（图像源实体增量，主理人批准）────────────────────────────
 * 【新增】ImageSourceId / ImageSourceKind / ImageSource
 * 【修改】ImageAssetMeta 新增必填 sourceId: ImageSourceId
 * 【不变】ErrorCode（17 枚举，源相关错误复用 INVALID_PARAMS / PROJECT_NOT_FOUND）
 *         其余全部类型逐字段不变。
 * ── 契约版本 v1.4（引脚扩展）──────────────────────────────────────────────
 * 【新增】PortDataType / CustomPort（引脚数据类型与用户自定义引脚）
 * 【修改】PipelineNode 新增可选 customPorts（历史图缺省 = 无自定义引脚，无需迁移）
 * 【不变】v1.3 及更早的全部类型逐字段不变；ErrorCode 仍为 17 枚举。
 * ── 契约版本 v1.4.1（引脚值绑定参数，主理人批准）────────────────────────
 * 【修改】CustomPort 新增可选 bindsParam（仅 direction==='in' 有意义）：
 *         声明该输入引脚收到值后写入节点的哪个参数 key，由引擎统一注入；
 *         字段缺省行为与 v1.4 完全一致，旧图无需迁移。
 * 【不变】其余全部类型逐字段不变。
 * ─────────────────────────────────────────────────────────────────────────
 */

/** 通用 ID：nanoid(12) 生成的字符串。 */
export type ID = string;
export type ProjectId = ID;
export type ImageId = ID;
export type ModelId = ID;
export type NodeId = ID;
export type EdgeId = ID;
export type AnnotationId = ID;

/** 二维点（原图像素坐标或 React Flow 画布坐标，视上下文而定）。 */
export interface Point2D {
  x: number;
  y: number;
}

/** 矩形：x/y 为左上角，w/h 为宽高，单位=原图像素。 */
export interface RectShape {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 通用加载状态。 */
export type LoadState = 'idle' | 'loading' | 'ready' | 'error';

/* ---------- 错误 ---------- */

/** 全应用统一错误码（17 枚举，冻结）。 */
export type ErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_FORMAT'
  | 'INVALID_PARAMS'
  | 'OPENCV_LOAD_FAILED'
  | 'ORT_INIT_FAILED'
  | 'MODEL_INVALID'
  | 'INFER_FAILED'
  | 'CYCLE_DETECTED'
  | 'PORT_MISMATCH'
  | 'MISSING_INPUT'
  | 'PROJECT_NOT_FOUND'
  | 'IMAGE_NOT_FOUND'
  | 'MODEL_NOT_FOUND'
  | 'TOOL_NOT_FOUND'
  | 'CANCELLED'
  | 'STORAGE_UNAVAILABLE'
  | 'UNKNOWN';

/** 全应用统一错误对象（UI 只消费它，不感知原生 Error）。 */
export interface AppError {
  code: ErrorCode;
  /** 面向用户的简体中文提示 */
  message: string;
  /** 面向开发者的细节（原始异常文本等），可选 */
  detail?: string;
}

/* ---------- 项目 ---------- */

/** 项目（持久化主体）。 */
export interface Project {
  id: ProjectId;
  name: string;
  /** ISO 8601 UTC */
  createdAt: string;
  updatedAt: string;
  /** 画布工具流结构（持久化主体） */
  graph: PipelineGraph;
  /** 标注类别表；P0 初始化为 ['目标']，P1 AN-04 开放编辑 */
  labels: string[];
  /** 概要统计（列表页展示），写入时机由各 store 显式 refreshStats 触发 */
  stats: ProjectStats;
}

/** 项目概要统计。 */
export interface ProjectStats {
  imageCount: number;
  nodeCount: number;
  annotationCount: number;
  modelCount: number;
}

/**
 * 子图元数据（v1.5 子图增量）。
 *
 * 子图 = 图的「分层视图」而非嵌套实体：全部节点/边仍平铺在同一张图里，
 * 节点经 PipelineNode.parentNodeId 表达归属（undefined = 主图节点）。
 * SubgraphMeta 只承载展示信息（标题、该层独立视口），随画布整体持久化。
 * 历史图缺省 subgraphs = 无子图（主图单层），无需迁移。
 */
export interface SubgraphMeta {
  /** 子图 id，同时是归属它的节点的 parentNodeId 值（NodeId 复用，保持同构） */
  id: NodeId;
  /** 用户可见标题 */
  title: string;
  /** 该层独立的 React Flow 视口，进入子图时恢复 */
  viewport?: { x: number; y: number; zoom: number };
}

/** 流水线图结构（节点 + 有向边 + 视口 + 子图元数据）。 */
export interface PipelineGraph {
  nodes: PipelineNode[];
  edges: PipelineEdge[];
  /** React Flow 视口，恢复画布时使用 */
  viewport?: { x: number; y: number; zoom: number };
  /** 【v1.5 新增】子图元数据；缺省 = 无子图（历史图兼容，无需迁移） */
  subgraphs?: SubgraphMeta[];
}

/* ---------- 流水线 ---------- */

/** 节点种类（P0 全集 + v1.5 子图锚点；新增种类需架构师修订架构文档）。 */
export type NodeKind =
  | 'threshold'
  | 'canny'
  | 'morphology'
  | 'filter'
  | 'templateMatch'
  | 'contour'
  | 'onnxDetect'
  | 'onnxSegment'
  | 'subgraph';

/**
 * 引脚数据类型（v1.4）。决定引脚配色、连线兼容性校验与引擎取值口径。
 * - 'image'：CvMat 图像引脚（原有唯一类型，保持 id='in'/'tmpl'/'out' 兼容）；
 * - 'number' / 'text' / 'table' / 'rects' / 'mask'：常见结构化输出引脚；
 * - 'any'：通配引脚，可与任意类型互连（供自定义引脚兜底）。
 */
export type PortDataType = 'image' | 'number' | 'text' | 'table' | 'rects' | 'mask' | 'any';

/** 节点端口。P0 所有端口 accept 均为 'image'；输出端口固定 id='out'（v1.4 起类型见 PortDataType）。 */
export interface NodePort {
  id: string;
  label: string;
  accept: 'image';
}

/** 用户自定义引脚（v1.4）：随 PipelineNode 一起持久化，id 在节点内唯一。 */
export interface CustomPort {
  /** 节点内唯一 id，同时作为 React Flow Handle id / 边的 sourcePort|targetPort */
  id: string;
  /** 用户可见名称（中文或英文输入，原样保存） */
  label: string;
  direction: 'in' | 'out';
  dataType: PortDataType;
  /**
   * 【v1.4.1 新增】引脚值 → 参数绑定（仅 direction==='in' 时有意义）：
   * 声明该输入引脚收到值后写入节点的哪个参数 key（须为该工具 paramSchema 中的字段）。
   * 引擎在执行节点前统一注入（applyPinBindings）：引脚有连线值时覆盖 params，
   * 未连线时保持参数面板原值。缺省 = 不绑定，行为与 v1.4 完全一致（旧图兼容）。
   * 'switch' / table / rects / mask 等类型不参与绑定（UI 不提供入口，引擎侧同样拒绝）。
   */
  bindsParam?: string;
}

/** 节点参数值（UI 可编辑的标量集合）。 */
export type ParamValue = number | string | boolean | string[];
export type NodeParams = Record<string, ParamValue>;

/** 流水线节点。 */
export interface PipelineNode {
  id: NodeId;
  kind: NodeKind;
  /** React Flow 画布坐标（与图像像素坐标无关） */
  position: Point2D;
  params: NodeParams;
  /** 仅 onnx* 节点：绑定的模型 ID */
  modelId?: ModelId;
  /** 用户自定义别名，缺省用 ToolMeta.title */
  title?: string;
  /** 【v1.4 新增】用户自定义引脚；缺省/空数组表示无自定义引脚（旧图兼容） */
  customPorts?: CustomPort[];
  /**
   * 【v1.5 新增】归属子图 id（= SubgraphMeta.id）；缺省 = 主图节点。
   * 子图锚点节点（kind='subgraph'）本身恒在主图层，其 parentNodeId 为 undefined；
   * 内部节点的 parentNodeId 指向该锚点 id。
   */
  parentNodeId?: NodeId;
  /** 【v1.5 新增】子图锚点在画布上的展开态：true = 内部节点平铺在锚点周围显示。缺省 = 收起。 */
  expanded?: boolean;
}

/** 有向边：source 的 sourcePort → target 的 targetPort。 */
export interface PipelineEdge {
  id: EdgeId;
  source: NodeId;
  sourcePort: string;
  target: NodeId;
  targetPort: string;
}

/* ---------- 图像源 ---------- */

/** 图像源 ID（nanoid(12)，与通用 ID 同构）。 */
export type ImageSourceId = ID;

/** 图像源种类（P0 UI 只开放 folder/gallery；camera 仅预留枚举）。 */
export type ImageSourceKind = 'folder' | 'gallery' | 'camera';

/** 图像源（项目 1:N 源的实体；图片通过 sourceId 归属它）。 */
export interface ImageSource {
  id: ImageSourceId;
  projectId: ProjectId;
  name: string;
  kind: ImageSourceKind;
  /** 默认源标记：与 name 无关，可重命名、不可删除、上传兜底目标 */
  isDefault: boolean;
  /** ISO 8601 UTC */
  createdAt: string;
}

/**
 * 图像元数据（可安全进 React 状态；Blob 另存，经专用 API 获取）。
 */
export interface ImageAssetMeta {
  id: ImageId;
  projectId: ProjectId;
  /** 【v1.3 新增·必填】迁移保证所有存量图片有值 */
  sourceId: ImageSourceId;
  fileName: string;
  /** 原图像素尺寸（入库时解码测得） */
  width: number;
  height: number;
  sizeBytes: number;
  /** 'image/jpeg' | 'image/png' | 'image/bmp' | 'image/webp' */
  mimeType: string;
  /** 入库时间，ISO 8601 UTC */
  createdAt: string;
  /** 缩略图尺寸（约 200px），冗余记录便于 UI 布局 */
  thumbWidth: number;
  thumbHeight: number;
}

/* ---------- 模型 ---------- */

/** ONNX 模型元数据（二进制字节另存 IndexedDB models store）。 */
export interface ModelMeta {
  id: ModelId;
  projectId: ProjectId;
  /** 原文件名，如 yolov8n.onnx */
  fileName: string;
  sizeBytes: number;
  createdAt: string;
}

/* ---------- 标注 ---------- */

/** 标注公共字段（判别联合基座）。 */
export interface AnnotationBase {
  id: AnnotationId;
  projectId: ProjectId;
  imageId: ImageId;
  /** 类别名（取自 Project.labels） */
  label: string;
  /** 显示色，缺省由 UI 按 label 哈希生成 */
  color?: string;
  createdAt: string;
}

/** 矩形标注。 */
export interface RectAnnotation extends AnnotationBase {
  shape: { type: 'rect' } & RectShape;
}

/** 多边形标注（≥3 点，顶点顺序即绘制顺序）。 */
export interface PolygonAnnotation extends AnnotationBase {
  shape: { type: 'polygon'; points: Point2D[] };
}

/** 标注判别联合。 */
export type Annotation = RectAnnotation | PolygonAnnotation;

/* ---------- 推理结果与预览 ---------- */

/** 单个检测目标（坐标为原图像素）。 */
export interface Detection {
  label: string;
  score: number;
  box: RectShape;
}

/** 分割掩码：width/height 为掩码自身尺寸，data 为 0/1 掩码（行优先）。 */
export interface SegMask {
  label: string;
  score: number;
  mask: { width: number; height: number; data: Uint8Array };
}

/** 轮廓命中（contour 节点 overlay）。 */
export interface ContourHit {
  points: Point2D[];
  area: number;
  bbox: RectShape;
}

/** 模板匹配命中（templateMatch 节点 overlay）。 */
export interface MatchHit {
  rect: RectShape;
  score: number;
}

/** 结构化叠加渲染载荷：预览层把它画在输出图像之上（原图坐标）。 */
export type PreviewPayload =
  | { kind: 'infer'; detections: Detection[]; masks: SegMask[] }
  | { kind: 'contours'; contours: ContourHit[] }
  | { kind: 'template'; matches: MatchHit[] };

/** 表格行（轮廓分析等表格输出），列名即 key。 */
export interface TableRow {
  [column: string]: string | number;
}

/* ---------- 运行时状态（UI 可观察） ---------- */

/** 节点运行状态枚举。 */
export type NodeRunStatus = 'idle' | 'running' | 'ok' | 'error' | 'cancelled';

/** 单节点运行时状态（UI 可观察）。 */
export interface NodeRunState {
  status: NodeRunStatus;
  durationMs?: number;
  error?: AppError;
  /** 输出图像预览 dataURL（≤480px JPEG，引擎生成），点击可放大 */
  previewUrl?: string;
  /** 结构化叠加（检测框/轮廓/模板命中），渲染在 previewUrl 之上 */
  overlay?: PreviewPayload;
  /** 表格输出 */
  table?: TableRow[];
}

/* ---------- DL 推理参数（用户自配，冻结字段名） ---------- */

/** DL 推理参数。 */
export interface InferParams {
  task: 'detect' | 'segment';
  /** 默认 640 */
  inputWidth: number;
  /** 默认 640 */
  inputHeight: number;
  /** 置信度阈值，0~1，默认 0.25 */
  confThreshold: number;
  /** NMS IoU，0~1，默认 0.45 */
  iouThreshold: number;
  /** 类别名列表；缺省按索引生成 class_0..class_N */
  classLabels?: string[];
}
