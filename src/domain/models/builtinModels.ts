/**
 * 内置模型目录（P1 增强）：精选 HuggingFace 上的小型 ONNX 模型。
 *
 * 设计要点：
 * - 只收录"小体积 + 输出布局与本引擎后处理约定一致"的模型，避免首屏/存储负担；
 * - id 使用 `builtin:` 前缀（nanoid 序列不含冒号，与上传模型 id 天然隔离）；
 * - 内置模型下载后写入与上传模型相同的 IndexedDB models store，
 *   只是 projectId 使用哨兵值，因此引擎侧 getModelBytes(id) 零改动即可跨会话加载；
 * - COCO-80 类别随目录附带：一是让检测结果直接显示类别名，二是让后处理能
 *   依据类别数区分「4+K（无 obj）」与「4+1+K（有 obj）」两种 YOLO 布局。
 *
 * 已实测（2026-12-03）候选与输出布局：
 * - yolov8n-int8：3.6MB，images[1,3,640,640] → output0[1,84,8400]（4+80，无 obj）
 * - yolov8n：12.8MB，images[1,3,640,640] → output0[1,84,8400]（4+80，无 obj）
 * - yolov8n-seg：13.8MB，input[1,3,640,640] → output[batch,C,8400] + proto[batch,32,160,160]
 * - Kalray 的 yolov8n.optimized.onnx 输出为多尺度 [1,144,80/40/20] 三头，与本引擎
 *   单输出后处理不兼容，故不收录。
 */

/** 内置模型在 models store 中使用的哨兵 projectId（不会与真实项目 id 冲突）。 */
export const BUILTIN_PROJECT_ID = '__builtin_models__';

/** 内置模型 id 前缀。 */
export const BUILTIN_ID_PREFIX = 'builtin:';

/** 内置模型任务类型（与 NodeKind 的 DL 两块对应）。 */
export type BuiltinTask = 'detect' | 'segment';

/** 内置模型目录项。 */
export interface BuiltinModelSpec {
  /** 稳定 id，形如 builtin:yolov8n-int8 */
  id: string;
  /** 目录 key（id 去掉前缀） */
  key: string;
  /** 展示名 */
  name: string;
  /** 适用任务 */
  task: BuiltinTask;
  /** HuggingFace 仓库 */
  repoId: string;
  /** 仓库内 ONNX 文件路径 */
  fileName: string;
  /** 预期体积（字节），用于下载前展示与下载后校验 */
  sizeBytes: number;
  /** 模型输入宽高 */
  inputWidth: number;
  /** 模型输入高 */
  inputHeight: number;
  /** 类别标签（COCO-80 顺序） */
  classLabels: readonly string[];
  /** 简短说明 */
  description: string;
}

/** COCO-80 类别（Ultralytics YOLOv8 默认类别顺序）。 */
export const COCO_LABELS: readonly string[] = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck',
  'boat', 'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench',
  'bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra',
  'giraffe', 'backpack', 'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee',
  'skis', 'snowboard', 'sports ball', 'kite', 'baseball bat', 'baseball glove',
  'skateboard', 'surfboard', 'tennis racket', 'bottle', 'wine glass', 'cup',
  'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange',
  'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair', 'couch',
  'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse',
  'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink',
  'refrigerator', 'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier',
  'toothbrush',
];

/** 内置模型目录（冻结顺序：检测小/大 → 分割）。 */
export const BUILTIN_MODELS: readonly BuiltinModelSpec[] = [
  {
    id: `${BUILTIN_ID_PREFIX}yolov8n-int8`,
    key: 'yolov8n-int8',
    name: 'YOLOv8n-int8（检测·轻量）',
    task: 'detect',
    repoId: 'Evintkoo/yolov8n-int8-onnx',
    fileName: 'yolov8n-int8.onnx',
    sizeBytes: 3_598_301,
    inputWidth: 640,
    inputHeight: 640,
    classLabels: COCO_LABELS,
    description: '3.4MB，COCO-80 目标检测；体积最小，推荐首次使用',
  },
  {
    id: `${BUILTIN_ID_PREFIX}yolov8n`,
    key: 'yolov8n',
    name: 'YOLOv8n（检测·标准）',
    task: 'detect',
    repoId: 'salim4n/yolov8n-detect-onnx',
    fileName: 'yolov8n-onnx-web/yolov8n.onnx',
    sizeBytes: 12_823_637,
    inputWidth: 640,
    inputHeight: 640,
    classLabels: COCO_LABELS,
    description: '12.2MB，COCO-80 目标检测；FP32 精度更高',
  },
  {
    id: `${BUILTIN_ID_PREFIX}yolov8n-seg`,
    key: 'yolov8n-seg',
    name: 'YOLOv8n-seg（实例分割）',
    task: 'segment',
    repoId: 'mobilint/YOLOv8n-seg',
    fileName: 'yolov8n-seg.onnx',
    sizeBytes: 13_834_790,
    inputWidth: 640,
    inputHeight: 640,
    classLabels: COCO_LABELS,
    description: '13.2MB，COCO-80 实例分割；仅在「实例分割」节点可用',
  },
];

/** 按 id 取内置模型规格；非内置 id 返回 undefined。 */
export function findBuiltinModel(id: string): BuiltinModelSpec | undefined {
  return BUILTIN_MODELS.find((m) => m.id === id);
}

/** 判断是否内置模型 id。 */
export function isBuiltinModelId(id: string): boolean {
  return id.startsWith(BUILTIN_ID_PREFIX);
}

/** 拼接 HuggingFace resolve 下载链接（浏览器可直连，CDN 返回 CORS 头）。 */
export function builtinModelUrl(spec: BuiltinModelSpec): string {
  return `https://huggingface.co/${spec.repoId}/resolve/main/${spec.fileName}?download=true`;
}
