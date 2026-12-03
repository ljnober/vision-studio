/**
 * 持久化层统一出口（IndexedDB 全应用唯一访问入口）。
 * 状态层/UI 层只允许从 `@persistence`（本文件）导入 API；
 * db.ts 的类型（ImageRecord 等）一并从这里透出，禁止深入引用内部实现模块。
 */
export {
  DB_NAME,
  DB_VERSION,
  getDb,
  toPersistenceError,
} from './db';
export type {
  ImageRecord,
  ModelRecord,
  ThumbRecord,
  VisionStudioDB,
  VisionStudioDatabase,
} from './db';
export {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  patchProject,
  refreshStats,
  saveGraph,
  updateProject,
} from './projectDb';
export {
  countImages,
  deleteImage,
  getImageBlob,
  getImageMeta,
  getThumbBlob,
  importImages,
  listImageAssets,
  putImage,
} from './imageDb';
export {
  countImagesBySource,
  createSource,
  deleteSourceCascade,
  ensureDefaultSource,
  getSource,
  listImagesBySource,
  listSources,
  renameSource,
} from './sourceDb';
export {
  deleteModel,
  getModelBytes,
  getModelMeta,
  listBuiltinModels,
  listModels,
  saveBuiltinModel,
  saveModel,
} from './modelDb';
export {
  countAnnotations,
  deleteAnnotation,
  deleteAnnotationsByImage,
  listAnnotations,
  putAnnotations,
  saveAnnotation,
} from './annotationDb';
export { createThumb } from './thumbnail';
export { getStorageInfo } from './storageInfo';
