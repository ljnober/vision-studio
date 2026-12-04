/**
 * 系统级文案收敛点（★ 共享知识第 3 条）——v1.2 改造为 i18n 薄包装。
 * （02-ux-i18n-spec.md §2.6：MESSAGES 改为 getter 形式，读取时刻经全局 t() 解析；
 *  模板函数改为一行 t() 调用。既有键名与签名不变，**约 40 处非 React 调用点零改动
 *  即获得双语能力**；React 组件由 Phase 3 逐文件替换为 useTranslation。）
 * 调用约定不变：跨组件复用或错误场景文案必须引用本文件常量；
 * 组件内一次性文案已直接迁移字典（shared/i18n/locales/*），不要再往此处新增。
 */
import { t } from '@shared/i18n';

/** 上传/导入成功汇总模板（N 成功 / M 失败）。 */
export function msgImportSummary(ok: number, failed: number): string {
  return t('images.importSummary', { ok, failed });
}

/** 单张导入失败明细（文件名 + 原因）。 */
export function msgImportItemFailed(fileName: string, reason: string): string {
  return t('images.importItemFailed', { fileName, reason });
}

/** 系统级固定文案（getter 薄包装：读取时刻解析当前语言）。 */
export const MESSAGES = {
  /** 应用名 */
  get APP_NAME() { return t('common.appName'); },

  /* —— 项目 —— */
  get PROJECT_CREATED() { return t('projects.created'); },
  get PROJECT_DELETED() { return t('projects.deleted'); },
  get PROJECT_RENAMED() { return t('projects.renamed'); },
  get PROJECT_NOT_SELECTED() { return t('projects.notSelected'); },

  /* —— 图像 —— */
  get IMAGE_UPLOADED() { return t('images.uploaded'); },
  get IMAGE_DELETED() { return t('images.deleted'); },
  get IMAGE_IMPORTING() { return t('images.importing'); },
  get NO_IMAGE_SELECTED() { return t('images.noImageSelected'); },

  /* —— 模型 —— */
  get MODEL_SAVED() { return t('pipeline.modelSaved'); },
  get MODEL_DELETED() { return t('pipeline.modelDeleted'); },
  get MODEL_INVALID_EXT() { return t('pipeline.modelInvalidExt'); },
  get MODEL_INVALID_SIZE() { return t('pipeline.modelInvalidSize'); },

  /* —— 画布/执行 —— */
  get PIPELINE_RUNNING() { return t('pipeline.running'); },
  get PIPELINE_DONE() { return t('pipeline.done'); },
  get PIPELINE_CANCELLED() { return t('pipeline.cancelled'); },
  get PIPELINE_NEED_IMAGE() { return t('pipeline.needImage'); },
  get GRAPH_SAVED() { return t('pipeline.saved'); },
  get GRAPH_HAS_CYCLE() { return t('pipeline.hasCycle'); },
  GRAPH_NODE_RUNNING: (title: string): string => t('pipeline.nodeRunning', { title }),
  /** 画布无节点时运行整线的提示。 */
  get PIPELINE_EMPTY_CANVAS() { return t('pipeline.emptyCanvasHint'); },
  /** 整线运行中某节点失败、后续节点被中止。 */
  get PIPELINE_INTERRUPTED() { return t('pipeline.interrupted'); },
  /** 单节点运行成功。 */
  GRAPH_NODE_DONE: (title: string): string => t('pipeline.nodeDone', { title }),
  /** 清空画布成功。 */
  get GRAPH_CLEARED() { return t('pipeline.cleared'); },
  /** 清空画布的确认框标题。 */
  get GRAPH_CLEAR_CONFIRM_TITLE() { return t('pipeline.clearConfirmTitle'); },
  /** 清空画布的确认框说明。 */
  get GRAPH_CLEAR_CONFIRM_CONTENT() { return t('pipeline.clearConfirmContent'); },
  /** 清空画布的确认按钮文案。 */
  get GRAPH_CLEAR_CONFIRM_BUTTON() { return t('pipeline.clearConfirmButton'); },
  /** 画布为空时的引导标题。 */
  get GRAPH_EMPTY_TITLE() { return t('pipeline.emptyTitle'); },
  /** 画布为空时的引导说明。 */
  get GRAPH_EMPTY_DESCRIPTION() { return t('pipeline.emptyDescription'); },
  /** 未选中节点时的参数面板引导标题。 */
  get GRAPH_NO_NODE_SELECTED() { return t('pipeline.noNodeSelected'); },
  /** 未选中节点时的参数面板引导说明。 */
  get GRAPH_NO_NODE_SELECTED_DESCRIPTION() { return t('pipeline.noNodeSelectedDescription'); },
  /** 工具块未注册、参数不可编辑。 */
  get GRAPH_TOOL_NOT_REGISTERED() { return t('pipeline.toolNotRegistered'); },
  /** 当前项目没有可用模型（模型经 ParamPanel 的 model 字段上传绑定，无独立导入页）。 */
  get GRAPH_NO_MODEL_AVAILABLE() { return t('pipeline.noModelAvailable'); },
  /** model 字段的上传按钮文案。 */
  get GRAPH_MODEL_UPLOAD() { return t('pipeline.modelUpload'); },
  /** model 字段上传中的提示。 */
  get GRAPH_MODEL_UPLOADING() { return t('pipeline.modelUploading'); },
  /** model 字段上传区的说明。 */
  get GRAPH_MODEL_UPLOAD_HINT() { return t('pipeline.modelUploadHint'); },
  /** 预览对话框中节点无预览图。 */
  get GRAPH_NO_PREVIEW() { return t('pipeline.noPreview'); },
  /** 预览对话框标题兜底（节点不存在时）。 */
  get GRAPH_PREVIEW_DEFAULT_TITLE() { return t('pipeline.previewDefaultTitle'); },
  /** 未选中节点时「运行选中节点」按钮的悬浮提示。 */
  get GRAPH_SELECT_NODE_HINT() { return t('pipeline.selectNodeHint'); },
  /** 模型下拉中的「未绑定模型」选项。 */
  get GRAPH_MODEL_UNBOUND() { return t('pipeline.modelUnbound'); },
  /** 无项目时工作台的引导说明。 */
  get PIPELINE_SELECT_PROJECT_HINT() { return t('pipeline.selectProjectHint'); },
  /** 「预览选中节点」按钮文案。 */
  get GRAPH_PREVIEW_SELECTED() { return t('pipeline.previewSelected'); },
  /** 画布底部结果预览条的标题。 */
  get GRAPH_RESULT_STRIP() { return t('pipeline.resultStrip'); },
  /** 【v1.5】跨层连线被拒绝（子图功能）。 */
  get GRAPH_CONNECT_CROSS_LAYER() { return t('pipeline.subgraph.crossLayer'); },

  /* —— 标注 —— */
  get ANNOTATION_SAVED() { return t('annotate.saved'); },
  get ANNOTATION_DELETED() { return t('annotate.deleted'); },
  get ANNOTATION_EXPORTED() { return t('annotate.exported'); },
  get ANNOTATION_MIN_POINTS() { return t('annotate.minPoints'); },
  get ANNOTATION_EMPTY_EXPORT() { return t('annotate.emptyExport'); },
  get ANNOTATION_MIN_DRAG() { return t('annotate.minDrag'); },

  /* —— 环境/引擎 —— */
  get CV_LOADING() { return t('engine.cvRuntimeLoading'); },
  get CV_READY() { return t('engine.cvRuntimeReady'); },
  get CV_LOAD_FAILED() { return t('engine.cvRuntimeFailed'); },
  get ORT_BACKEND_WEBGPU() { return t('engine.ortBackendWebgpu'); },
  get ORT_BACKEND_WASM() { return t('engine.ortBackendWasm'); },

  /* —— 存储 —— */
  get STORAGE_UNAVAILABLE() { return t('common.storageUnavailable'); },
  get STORAGE_QUOTA_EXCEEDED() { return t('common.storageQuota'); },

  /* —— 通用 —— */
  /** 网络断开提示。 */
  get NETWORK_OFFLINE() { return t('common.networkOffline'); },
  /** 网络恢复提示。 */
  get NETWORK_ONLINE() { return t('common.networkOnline'); },
  /** 项目重命名为空时的提示。 */
  get PROJECT_NAME_EMPTY() { return t('projects.nameEmpty'); },
  CONFIRM_DELETE_PROJECT: (name: string): string =>
    t('projects.deleteConfirm', { name }),
  get CONFIRM_DELETE_IMAGE() { return t('images.deleteConfirm'); },
  get CONFIRM_DELETE_ANNOTATION() { return t('annotate.deleteConfirm'); },
  get CONFIRM_DELETE_MODEL() { return t('annotate.modelDeleteConfirm'); },
  get UNKNOWN_ERROR() { return t('common.unknownError'); },
  get OPERATION_CANCELLED() { return t('common.operationCancelled'); },

  /* —— 存储统一化（T05 追加：既有键与签名全部不变） —— */
  get STORAGE_OTHER_TAB() { return t('storage.degraded.otherTab'); },
  get STORAGE_LIMITED_FILTER() { return t('storage.degraded.limitedFilter'); },
  get STORAGE_OPFS_UNAVAILABLE() { return t('storage.degraded.opfsUnavailable'); },
  get STORAGE_MIGRATION_DONE() { return t('storage.migration.done'); },
  STORAGE_INVALID_COUNT: (count: number): string => t('storage.reconcile.invalid', { count }),
} as const;
