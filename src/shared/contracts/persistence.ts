/**
 * 持久化层接口契约（★ 冻结，ARCHITECTURE.md 2.3 节）。
 * IndexedDB 唯一访问入口；实现位于 src/persistence/*（T03）。
 * 红线：批量写入必须合并进单事务；写 projects 前先读改写整对象。
 *
 * ── 契约版本 v1.3（图像源实体增量，主理人批准）────────────────────────────
 * 【新增】sourceDb API：createSource / ensureDefaultSource / listSources / getSource /
 *         renameSource / deleteSourceCascade / listImagesBySource / countImagesBySource
 * 【修改】putImage 入参加 sourceId；importImages 在 files 后、hooks 前增加 sourceId
 * 【不变】其余全部声明签名。
 * ─────────────────────────────────────────────────────────────────────────
 */
import type {
  Annotation,
  AnnotationId,
  AppError,
  ImageAssetMeta,
  ImageId,
  ImageSource,
  ImageSourceId,
  ImageSourceKind,
  ModelMeta,
  ModelId,
  PipelineGraph,
  Project,
  ProjectId,
  ProjectStats,
} from '../types';

/* ============ projectDb.ts ============ */

/** 创建项目（labels 初始化为 ['目标']，graph 为空图，stats 归零）。 */
export declare function createProject(name: string): Promise<Project>;

/** 全量项目列表（按 updatedAt 降序）。 */
export declare function listProjects(): Promise<Project[]>;

/** 按 id 取项目；不存在返回 undefined。 */
export declare function getProject(id: ProjectId): Promise<Project | undefined>;

/** 全量覆盖写（自动刷新 updatedAt）。 */
export declare function updateProject(p: Project): Promise<void>;

/** 部分更新（name/labels/viewport 等），返回合并后的 Project。 */
export declare function patchProject(
  id: ProjectId,
  patch: Partial<Omit<Project, 'id' | 'createdAt'>>,
): Promise<Project>;

/** 画布结构保存（画布操作防抖 300ms 后调用）。 */
export declare function saveGraph(projectId: ProjectId, graph: PipelineGraph): Promise<void>;

/** 级联删除：图像+缩略图+标注+模型，一并清除。 */
export declare function deleteProject(id: ProjectId): Promise<void>;

/** 重算 stats 并回写，返回新 stats。 */
export declare function refreshStats(projectId: ProjectId): Promise<ProjectStats>;

/* ============ imageDb.ts ============ */

/**
 * 单图入库：校验（格式/≤50MB）→解码测尺寸→生成缩略图→批量事务写入。
 * 失败抛 AppError。v1.3：sourceId 指定图片所属图像源。
 */
export declare function putImage(input: {
  projectId: ProjectId;
  sourceId: ImageSourceId;
  file: File;
}): Promise<ImageAssetMeta>;

/**
 * 批量导入：并发 4/批异步推进，不阻塞 UI；返回成功与失败明细。
 * v1.3：sourceId 置于 files 之后、hooks 之前。
 */
export declare function importImages(
  projectId: ProjectId,
  files: File[],
  sourceId: ImageSourceId,
  hooks?: {
    onItemDone?: (done: number, total: number, current: string) => void;
    signal?: AbortSignal;
  },
): Promise<{ ok: ImageAssetMeta[]; failed: { file: File; error: AppError }[] }>;

/** 项目全部图像元数据（按 createdAt 降序）。 */
export declare function listImageAssets(projectId: ProjectId): Promise<ImageAssetMeta[]>;

/** 按 id 取图像元数据；不存在返回 undefined。 */
export declare function getImageMeta(id: ImageId): Promise<ImageAssetMeta | undefined>;

/** 取图像原始 Blob；不存在抛 AppError{code:'IMAGE_NOT_FOUND'}。 */
export declare function getImageBlob(id: ImageId): Promise<Blob>;

/** 取缩略图 Blob；不存在返回 undefined。 */
export declare function getThumbBlob(id: ImageId): Promise<Blob | undefined>;

/** 级联删除该图的全部标注 + 缩略图 + 原图。 */
export declare function deleteImage(id: ImageId): Promise<void>;

/** 项目图像计数。 */
export declare function countImages(projectId: ProjectId): Promise<number>;

/* ============ sourceDb.ts ============ */

/** 新建图像源；name 去首尾空白后不得为空（空名 → INVALID_PARAMS）。 */
export declare function createSource(
  projectId: ProjectId,
  name: string,
  kind: ImageSourceKind,
  isDefault?: boolean,
): Promise<ImageSource>;

/** 项目默认源兜底：已有 isDefault 源则复用，否则新建 name='默认图像源'/kind='gallery'/isDefault=true。 */
export declare function ensureDefaultSource(projectId: ProjectId): Promise<ImageSource>;

/** 项目全部图像源（按 createdAt 升序）。 */
export declare function listSources(projectId: ProjectId): Promise<ImageSource[]>;

/** 按 id 取图像源；不存在返回 undefined。 */
export declare function getSource(id: ImageSourceId): Promise<ImageSource | undefined>;

/** 重命名图像源（不影响 isDefault 标记）；空名 → INVALID_PARAMS。 */
export declare function renameSource(id: ImageSourceId, name: string): Promise<ImageSource>;

/** 单事务级联：该源全部图片 + 缩略图 + 标注 + 源本体；默认源拒绝（INVALID_PARAMS）。 */
export declare function deleteSourceCascade(id: ImageSourceId): Promise<{ imageIds: ImageId[] }>;

/** 某源下全部图像元数据（按 createdAt 降序）。 */
export declare function listImagesBySource(sourceId: ImageSourceId): Promise<ImageAssetMeta[]>;

/** 某源下图像计数（sourceId 索引 count）。 */
export declare function countImagesBySource(sourceId: ImageSourceId): Promise<number>;

/* ============ modelDb.ts ============ */

/** 校验扩展名 .onnx 与 ≤500MB 后入库，返回 ModelMeta。 */
export declare function saveModel(projectId: ProjectId, file: File): Promise<ModelMeta>;

/** 按 id 取模型元数据；不存在返回 undefined。 */
export declare function getModelMeta(id: ModelId): Promise<ModelMeta | undefined>;

/** 项目全部模型元数据。 */
export declare function listModels(projectId: ProjectId): Promise<ModelMeta[]>;

/** 供 ORT 使用（传 ArrayBuffer 引用即可）。 */
export declare function getModelBytes(id: ModelId): Promise<Uint8Array>;

/** 删除模型记录与二进制。 */
export declare function deleteModel(id: ModelId): Promise<void>;

/* ============ annotationDb.ts ============ */

/** 按项目列出标注；imageId 给定时只取该图（按 createdAt 升序）。 */
export declare function listAnnotations(projectId: ProjectId, imageId?: ImageId): Promise<Annotation[]>;

/** 单条保存。 */
export declare function saveAnnotation(a: Annotation): Promise<void>;

/** 批量事务写（性能红线：禁止循环单条写）。 */
export declare function putAnnotations(items: Annotation[]): Promise<void>;

/** 删除单条标注。 */
export declare function deleteAnnotation(id: AnnotationId): Promise<void>;

/** 删除某图全部标注。 */
export declare function deleteAnnotationsByImage(imageId: ImageId): Promise<void>;

/** 项目标注计数。 */
export declare function countAnnotations(projectId: ProjectId): Promise<number>;

/* ============ thumbnail.ts ============ */

/** 解码图像文件并生成 ~200px 缩略图 Blob（webp）。 */
export declare function createThumb(
  file: File,
): Promise<{ blob: Blob; thumbWidth: number; thumbHeight: number }>;

/* ============ storageInfo.ts ============ */

/** navigator.storage.estimate() 用量查询（不支持时 usage/quota 返回 0）。 */
export declare function getStorageInfo(): Promise<{ usage: number; quota: number }>;
