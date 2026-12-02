/**
 * 全局限制值 / 默认参数 / 支持格式（★ 冻结契约）。
 * 数值口径与 ARCHITECTURE.md / PRD 保持一致；修改须经架构师确认。
 */
import type { InferParams, NodeKind } from './types';

/** 支持的图像 MIME 类型（入库校验白名单）。 */
export const SUPPORTED_IMAGE_MIME_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/bmp',
  'image/webp',
];

/** 支持的图像扩展名（大小写不敏感，含点）。 */
export const SUPPORTED_IMAGE_EXTENSIONS: readonly string[] = [
  '.jpg',
  '.jpeg',
  '.png',
  '.bmp',
  '.webp',
];

/** 单图大小上限：50MB（PRD IS-02）。 */
export const MAX_IMAGE_SIZE_BYTES: number = 50 * 1024 * 1024;

/** 单模型大小上限：500MB（PRD MD-02）。 */
export const MAX_MODEL_SIZE_BYTES: number = 500 * 1024 * 1024;

/** 模型文件扩展名。 */
export const MODEL_EXTENSION: string = '.onnx';

/** 批量导入并发数：每批 4 张（3.1 时序图）。 */
export const IMPORT_CONCURRENCY: number = 4;

/** 缩略图最长边（px）。 */
export const THUMBNAIL_MAX_SIZE: number = 200;

/** 节点输出预览 dataURL 最长边（px），引擎生成。 */
export const PREVIEW_MAX_SIZE: number = 480;

/** 画布结构防抖保存间隔（ms）。 */
export const GRAPH_SAVE_DEBOUNCE_MS: number = 300;

/** ORT session LRU 缓存容量（决策 D6）。 */
export const SESSION_LRU_CAPACITY: number = 2;

/** 项目初始标注类别（P0 固定，见架构 7.3）。 */
export const DEFAULT_PROJECT_LABELS: readonly string[] = ['目标'];

/** DL 推理默认参数（InferParams 冻结默认值）。 */
export const DEFAULT_INFER_PARAMS: Readonly<Omit<InferParams, 'task' | 'classLabels'>> = {
  inputWidth: 640,
  inputHeight: 640,
  confThreshold: 0.25,
  iouThreshold: 0.45,
};

/** contour 节点 table 输出列（冻结顺序）。 */
export const CONTOUR_TABLE_COLUMNS: readonly string[] = [
  '序号',
  '面积',
  '周长',
  'x',
  'y',
  '宽',
  '高',
  '质心x',
  '质心y',
];

/** 全部节点种类（NodeKind 全集，便于遍历与校验）。 */
export const ALL_NODE_KINDS: readonly NodeKind[] = [
  'threshold',
  'canny',
  'morphology',
  'filter',
  'templateMatch',
  'contour',
  'onnxDetect',
  'onnxSegment',
];

/** 输出端口固定 id（P0 契约）。 */
export const OUTPUT_PORT_ID: string = 'out';

/** 模板匹配额外输入端口 id（P0 唯一多输入节点）。 */
export const TEMPLATE_MATCH_TMPL_PORT: string = 'tmpl';

/** OpenCV.js vendor 路径（BASE_URL 相对）。 */
export const OPENCV_VENDOR_URL: string = 'vendor/opencv.js';

/** ORT wasm vendor 目录（BASE_URL 相对）。 */
export const ORT_WASM_DIR_URL: string = 'vendor/ort/';

/** localStorage 应用偏好键名（settingsStore persist 用）。 */
export const SETTINGS_STORAGE_KEY: string = 'vision-studio-settings';

/** 上次选中项目键名（独立键，供 projectStore 恢复）。 */
export const LAST_PROJECT_STORAGE_KEY: string = 'vision-studio-last-project';
