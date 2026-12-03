/**
 * 系统级中文文案（★ 共享知识第 3 条：可复用/错误/系统级文案唯一收敛点）。
 * 界面语言固定简体中文；组件内一次性按钮/标签可直接写中文，
 * 跨组件复用或错误场景文案必须引用本文件常量，为 P2 多语言留迁移点。
 */

/** 上传/导入成功汇总模板（N 成功 / M 失败）。 */
export function msgImportSummary(ok: number, failed: number): string {
  return `成功 ${ok} 张 / 失败 ${failed} 张`;
}

/** 单张导入失败明细（文件名 + 原因）。 */
export function msgImportItemFailed(fileName: string, reason: string): string {
  return `「${fileName}」导入失败：${reason}`;
}

/** 系统级固定文案。 */
export const MESSAGES = {
  /** 应用名 */
  APP_NAME: 'VisionStudio 视觉工作台',

  /* —— 项目 —— */
  PROJECT_CREATED: '项目已创建',
  PROJECT_DELETED: '项目已删除',
  PROJECT_RENAMED: '项目已重命名',
  PROJECT_NOT_SELECTED: '请先选择或创建项目',

  /* —— 图像 —— */
  IMAGE_UPLOADED: '图像已入库',
  IMAGE_DELETED: '图像已删除',
  IMAGE_IMPORTING: '正在导入图像…',
  NO_IMAGE_SELECTED: '请先在「图像源」中选择一张图像',

  /* —— 模型 —— */
  MODEL_SAVED: '模型已入库',
  MODEL_DELETED: '模型已删除',
  MODEL_INVALID_EXT: '仅支持 .onnx 模型文件',
  MODEL_INVALID_SIZE: '模型文件超出 500MB 限制',

  /* —— 画布/执行 —— */
  PIPELINE_RUNNING: '工具流运行中…',
  PIPELINE_DONE: '工具流运行完成',
  PIPELINE_CANCELLED: '运行已取消',
  PIPELINE_NEED_IMAGE: '运行前请先选择输入图像',
  GRAPH_SAVED: '画布结构已保存',
  GRAPH_HAS_CYCLE: '工具流中存在循环连接，请检查连线',
  GRAPH_NODE_RUNNING: (title: string): string => `正在运行「${title}」…`,
  /** 画布无节点时运行整线的提示。 */
  PIPELINE_EMPTY_CANVAS: '画布为空，请先添加工具块',
  /** 整线运行中某节点失败、后续节点被中止。 */
  PIPELINE_INTERRUPTED: '工具流运行中断，请查看节点错误信息',
  /** 单节点运行成功。 */
  GRAPH_NODE_DONE: (title: string): string => `「${title}」运行完成`,
  /** 清空画布成功。 */
  GRAPH_CLEARED: '画布已清空',
  /** 清空画布的确认框标题。 */
  GRAPH_CLEAR_CONFIRM_TITLE: '清空画布',
  /** 清空画布的确认框说明。 */
  GRAPH_CLEAR_CONFIRM_CONTENT: '将删除画布上的全部工具块与连线，此操作不可恢复。',
  /** 清空画布的确认按钮文案。 */
  GRAPH_CLEAR_CONFIRM_BUTTON: '清空',
  /** 画布为空时的引导标题。 */
  GRAPH_EMPTY_TITLE: '画布为空',
  /** 画布为空时的引导说明。 */
  GRAPH_EMPTY_DESCRIPTION: '从左侧工具面板点击或拖入工具块开始搭建流水线',
  /** 未选中节点时的参数面板引导标题。 */
  GRAPH_NO_NODE_SELECTED: '未选中节点',
  /** 未选中节点时的参数面板引导说明。 */
  GRAPH_NO_NODE_SELECTED_DESCRIPTION: '在画布中点击一个工具块，即可在此调整其参数',
  /** 工具块未注册、参数不可编辑。 */
  GRAPH_TOOL_NOT_REGISTERED: '该工具块未注册，无法编辑参数',
  /** 当前项目没有可用模型（模型经 ParamPanel 的 model 字段上传绑定，无独立导入页）。 */
  GRAPH_NO_MODEL_AVAILABLE: '当前项目暂无可用模型，请上传本机 .onnx 模型文件后在此绑定',
  /** model 字段的上传按钮文案。 */
  GRAPH_MODEL_UPLOAD: '上传 .onnx 模型',
  /** model 字段上传中的提示。 */
  GRAPH_MODEL_UPLOADING: '正在上传模型…',
  /** model 字段上传区的说明。 */
  GRAPH_MODEL_UPLOAD_HINT: '选择本机 .onnx 文件上传到当前项目（≤500MB），上传后自动绑定到本节点',
  /** 预览对话框中节点无预览图。 */
  GRAPH_NO_PREVIEW: '该节点暂无预览图',
  /** 预览对话框标题兜底（节点不存在时）。 */
  GRAPH_PREVIEW_DEFAULT_TITLE: '节点预览',
  /** 未选中节点时「运行选中节点」按钮的悬浮提示。 */
  GRAPH_SELECT_NODE_HINT: '请先在画布中选中一个节点',
  /** 模型下拉中的「未绑定模型」选项。 */
  GRAPH_MODEL_UNBOUND: '未绑定模型',
  /** 无项目时工作台的引导说明。 */
  PIPELINE_SELECT_PROJECT_HINT: '请先在「项目管理」中创建或选择一个项目，再回到工具流画布',
  /** 「预览选中节点」按钮文案。 */
  GRAPH_PREVIEW_SELECTED: '预览选中节点',
  /** 画布底部结果预览条的标题。 */
  GRAPH_RESULT_STRIP: '结果预览',

  /* —— 标注 —— */
  ANNOTATION_SAVED: '标注已保存',
  ANNOTATION_DELETED: '标注已删除',
  ANNOTATION_EXPORTED: '标注已导出',
  ANNOTATION_MIN_POINTS: '多边形至少需要 3 个顶点',
  ANNOTATION_EMPTY_EXPORT: '当前项目暂无标注，请先完成标注后再导出',
  ANNOTATION_MIN_DRAG: '拖动距离过小，已忽略（视为点击）',

  /* —— 环境/引擎 —— */
  CV_LOADING: '正在加载 OpenCV 运行时…',
  CV_READY: 'OpenCV 运行时就绪',
  CV_LOAD_FAILED: 'OpenCV 加载失败，请检查网络后重试',
  ORT_BACKEND_WEBGPU: '推理后端：WebGPU',
  ORT_BACKEND_WASM: '推理后端：WASM（WebGPU 不可用，已自动回退）',

  /* —— 存储 —— */
  STORAGE_UNAVAILABLE: '本地存储不可用，请检查浏览器设置（如隐私模式）',
  STORAGE_QUOTA_EXCEEDED: '浏览器存储空间不足，请删除部分项目或图片后重试',

  /* —— 通用 —— */
  /** 网络断开提示。 */
  NETWORK_OFFLINE: '网络连接已断开，部分功能不可用',
  /** 网络恢复提示。 */
  NETWORK_ONLINE: '网络连接已恢复',
  /** 项目重命名为空时的提示。 */
  PROJECT_NAME_EMPTY: '项目名称不能为空',
  CONFIRM_DELETE_PROJECT: (name: string): string =>
    `确定删除项目「${name}」吗？其图像、标注与模型将一并删除，此操作不可恢复。`,
  CONFIRM_DELETE_IMAGE: '确定删除该图像吗？其标注将一并删除。',
  CONFIRM_DELETE_ANNOTATION: '确定删除该标注吗？',
  CONFIRM_DELETE_MODEL: '确定删除该模型吗？绑定的节点将失效。',
  UNKNOWN_ERROR: '发生未知错误，请重试',
  OPERATION_CANCELLED: '操作已取消',
} as const;
