/**
 * onnxDetect —— DL 检测工具块（T07，统一契约 NodeExecutor）。
 * 职责：消费引擎注入的 ctx（session/modelBytes/inputs），完成
 * 「Mat→Tensor→run→detectPostprocess→Detection[]」闭环；
 * 输出图像 = 输入图像原样通过（新分配 clone Mat），检测结果放 overlay={kind:'infer'}。
 * 红线：执行器不自行加载模型（session LRU 属 T08 引擎层）；错误一律 AppError。
 */
import type {
  ExecutionContext,
  NodeExecutor,
  NodeResult,
  ParamField,
  ToolMeta,
} from '@shared/contracts/executor';
import {
  assertThresholds,
  detectPostprocess,
  imageToTensor,
} from '@engine/dl';
import type { PostprocessMeta } from '@engine/dl';
import { errInferFailed, errInvalidParams, toAppError } from '@shared/errors';
import { OUTPUT_PORT_ID } from '@shared/constants';
import type { CvMat, CvModule } from '@engine/cv/cvTypes';
import type { OrtTensor } from '@shared/contracts/dl';
import type { Detection } from '@shared/types';

/* ---------- 冻结 meta / paramSchema（ARCHITECTURE.md 2.6 表格） ---------- */

/** 工具块元信息。 */
const META: ToolMeta = {
  kind: 'onnxDetect',
  title: '目标检测（ONNX）',
  category: 'dl',
  description: '加载 ONNX 检测模型，输出目标框与置信度，支持 YOLO 系输出布局。',
};

/** 参数面板字段（ParamPanel 完全由它驱动，key 冻结不可改）。 */
const PARAM_SCHEMA: readonly ParamField[] = [
  {
    key: 'model',
    label: '模型',
    type: 'model',
    default: null,
    help: '选择内置检测模型（点击自动下载）或本项目的 .onnx 模型，也可上传本地文件',
  },
  {
    key: 'inputWidth',
    label: '输入宽度',
    type: 'number',
    default: 640,
    min: 32,
    max: 1280,
    step: 32,
    help: '模型输入张量宽度（像素）',
  },
  {
    key: 'inputHeight',
    label: '输入高度',
    type: 'number',
    default: 640,
    min: 32,
    max: 1280,
    step: 32,
    help: '模型输入张量高度（像素）',
  },
  {
    key: 'confThreshold',
    label: '置信度阈值',
    type: 'slider',
    default: 0.25,
    min: 0,
    max: 1,
    step: 0.05,
    help: '低于该分数的检测框将被过滤',
  },
  {
    key: 'iouThreshold',
    label: 'NMS IoU',
    type: 'slider',
    default: 0.45,
    min: 0,
    max: 1,
    step: 0.05,
    help: '非极大值抑制的交并比阈值',
  },
  {
    key: 'classLabels',
    label: '类别标签',
    type: 'labels',
    default: [],
    help: '可选，按模型输出顺序填写类别名；缺省按索引生成 class_N',
  },
];

/* ---------- 内部工具函数 ---------- */

/**
 * 从 ctx.params 中提取数值参数（缺省回退 schema 默认；NaN/∞ 视为非法）。
 */
function numParam(params: ExecutionContext['params'], key: string, fallback: number): number {
  const v = params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * 提取类别标签列表：ParamValue 中的 string[]（缺省 undefined）。
 */
function labelParam(params: ExecutionContext['params']): string[] | undefined {
  const v = params['classLabels'];
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) {
    const labels = v as string[];
    return labels.length > 0 ? labels : undefined;
    }
  return undefined;
}

/**
 * BGR cv.Mat → NCHW float32 RGB 输入张量（经 OffscreenCanvas）。
 * Mat 内存 → RGBA ImageData → drawImage（直接拉伸）→ imageToTensor。
 * 中间 Mat/Canvas 均在 finally 释放，绝不泄漏。
 */
async function matToTensor(cv: CvModule, mat: CvMat, inputW: number, inputH: number) {
  const channels = mat.channels();
  const rgba = new cv.Mat(mat.rows, mat.cols, cv.CV_8UC4);
  try {
    if (channels === 3) {
      cv.cvtColor(mat, rgba, cv.COLOR_BGR2RGBA);
    } else if (channels === 4) {
      cv.cvtColor(mat, rgba, cv.COLOR_BGRA2RGBA);
    } else if (channels === 1) {
      cv.cvtColor(mat, rgba, cv.COLOR_GRAY2RGBA);
    } else {
      throw errInvalidParams(`onnxDetect 输入 Mat 通道数不支持：${channels}`);
    }
    const canvas = new OffscreenCanvas(mat.cols, mat.rows);
    const ctx2d = canvas.getContext('2d');
    if (ctx2d === null) {
      throw errInvalidParams('OffscreenCanvas 2D 上下文不可用，无法预处理输入图像');
    }
    const imageData = ctx2d.createImageData(mat.cols, mat.rows);
    imageData.data.set(rgba.data);
    ctx2d.putImageData(imageData, 0, 0);
    const bitmap = await createImageBitmap(canvas, 0, 0, mat.cols, mat.rows);
    try {
      return await imageToTensor(bitmap, inputW, inputH);
    } finally {
      bitmap.close();
    }
  } finally {
    rgba.delete();
  }
}

/**
 * 找到输入端口 'in' 对应的 Mat（P0 DL 节点单输入，端口 id 固定 'in'）。
 */
function requireInputMat(ctx: ExecutionContext): CvMat {
  const entry = ctx.inputs.find((i) => i.port === 'in');
  if (entry === undefined) {
    throw errInvalidParams(`onnxDetect 缺少输入图像（port='in'）`);
  }
  return entry.mat;
}

/* ---------- 执行器实现 ---------- */

/** onnxDetect 执行器：实现 NodeExecutor 统一契约。 */
export const onnxDetect: NodeExecutor = {
  meta: META,
  paramSchema: PARAM_SCHEMA,

  /**
   * 执行 DL 检测：
   * 1. 校验 session/modelBytes 已注入（引擎保证，缺失即装配异常）；
   * 2. assertThresholds 前置校验（AppError 中文提示）；
   * 3. Mat→Tensor→run（取第一输出）→ detectPostprocess → Detection[]；
   * 4. 输出图像 = 输入 clone（新分配，引擎负责释放）；overlay={kind:'infer'}。
   */
  async run(ctx: ExecutionContext): Promise<NodeResult> {
    const { session, modelBytes, params } = ctx;

    /* —— 前置校验：引擎装配完整性 —— */
    if (session === null) {
      throw errInvalidParams('推理会话未注入，请检查模型绑定是否有效');
    }
    if (modelBytes === null) {
      throw errInvalidParams('模型权重未注入，请重新绑定模型');
    }
    void modelBytes; // 权重已由引擎用于创建 session，执行器只消费 session

    const inputWidth = numParam(params, 'inputWidth', 640);
    const inputHeight = numParam(params, 'inputHeight', 640);
    const confThreshold = numParam(params, 'confThreshold', 0.25);
    const iouThreshold = numParam(params, 'iouThreshold', 0.45);
    assertThresholds(confThreshold, iouThreshold);

    /* —— 输入图像：BGR Mat → Tensor —— */
    const mat = requireInputMat(ctx);
    const cv = ctx.cv;
    if (cv === null) {
      throw errInvalidParams('cv 模块未注入，无法预处理输入图像');
    }
    ctx.signal.throwIfAborted();
    const inputTensor = await matToTensor(cv, mat, inputWidth, inputHeight);

    /* —— 推理：取第一输入名/第一输出 —— */
    const inputName = session.inputNames[0];
    if (inputName === undefined) {
      throw errInvalidParams('模型无输入端口，无法执行推理');
    }
    ctx.onProgress?.(0.3);
    let outputs: Record<string, OrtTensor>;
    try {
      outputs = await session.run({ [inputName]: inputTensor });
    } catch (e) {
      throw errInferFailed(toAppError(e).detail);
    }

    /* —— 后处理：取第一输出做 detectPostprocess —— */
    const outputName = session.outputNames[0];
    const raw = outputName !== undefined ? outputs[outputName] : undefined;
    if (raw === undefined) {
      throw errInferFailed('模型无输出，推理失败');
    }
    const meta: PostprocessMeta = {
      inputW: inputWidth,
      inputH: inputHeight,
      origW: ctx.imageMeta.width,
      origH: ctx.imageMeta.height,
      confThreshold,
      iouThreshold,
      classLabels: labelParam(params),
    };
    const detections: Detection[] = detectPostprocess(raw, meta);

    /* —— 输出图像：输入原样通过（新分配 clone Mat） —— */
    const passthrough = mat.clone();
    ctx.onProgress?.(1);

    return {
      outputs: [{ port: OUTPUT_PORT_ID, mat: passthrough }],
      overlay: { kind: 'infer', detections, masks: [] },
    };
  },
};

export default onnxDetect;
