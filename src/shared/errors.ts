/**
 * AppError 工厂函数（★ 冻结契约）。
 * 约定（共享知识第 2 条）：任何层抛错一律抛 AppError（本文件工厂创建）；
 * 边界处用 toAppError(unknown) 归一化；UI 只消费 AppError.message，
 * 组件内禁止拼错误文案（可复用文案收敛在 shared/constants/messages.ts）。
 */
import type { AppError, ErrorCode } from './types';

/** 内部通用工厂：任意 ErrorCode + 用户文案 + 开发者细节。 */
function makeError(code: ErrorCode, message: string, detail?: string): AppError {
  return detail === undefined ? { code, message } : { code, message, detail };
}

/** 配额超出（超配额写入被浏览器拒绝）。 */
export function errQuotaExceeded(detail?: string): AppError {
  return makeError('QUOTA_EXCEEDED', '浏览器存储空间不足，请删除部分项目或图片后重试', detail);
}

/** 文件超出大小限制。 */
export function errFileTooLarge(detail?: string): AppError {
  return makeError('FILE_TOO_LARGE', '文件超出大小限制', detail);
}

/** 不支持的文件格式。 */
export function errUnsupportedFormat(detail?: string): AppError {
  return makeError('UNSUPPORTED_FORMAT', '不支持的文件格式', detail);
}

/** 参数非法（越界/缺失/类型不符）。 */
export function errInvalidParams(detail?: string): AppError {
  return makeError('INVALID_PARAMS', '参数不合法，请检查节点配置', detail);
}

/** OpenCV.js 加载失败。 */
export function errOpenCvLoadFailed(detail?: string): AppError {
  return makeError('OPENCV_LOAD_FAILED', 'OpenCV 加载失败，请检查网络后重试', detail);
}

/** ONNX Runtime 初始化失败（EP 探测/wasm 加载等）。 */
export function errOrtInitFailed(detail?: string): AppError {
  return makeError('ORT_INIT_FAILED', '推理引擎初始化失败，请重试', detail);
}

/** 模型无效（格式/输出布局不符约定）。 */
export function errModelInvalid(detail?: string): AppError {
  return makeError(
    'MODEL_INVALID',
    '模型无效或输出布局不符合约定，请确认模型输出布局与任务类型匹配',
    detail,
  );
}

/** 推理执行失败。 */
export function errInferFailed(detail?: string): AppError {
  return makeError('INFER_FAILED', '推理执行失败，请重试', detail);
}

/** 图结构存在环。 */
export function errCycleDetected(detail?: string): AppError {
  return makeError('CYCLE_DETECTED', '工具流中存在循环连接，请检查连线', detail);
}

/** 端口不匹配/未知端口。 */
export function errPortMismatch(detail?: string): AppError {
  return makeError('PORT_MISMATCH', '节点端口不匹配，请检查连线', detail);
}

/** 缺少必需输入。 */
export function errMissingInput(detail?: string): AppError {
  return makeError('MISSING_INPUT', '节点缺少必需的输入', detail);
}

/** 项目不存在。 */
export function errProjectNotFound(detail?: string): AppError {
  return makeError('PROJECT_NOT_FOUND', '项目不存在或已被删除', detail);
}

/** 图像不存在。 */
export function errImageNotFound(detail?: string): AppError {
  return makeError('IMAGE_NOT_FOUND', '图像不存在或已被删除', detail);
}

/** 模型不存在。 */
export function errModelNotFound(detail?: string): AppError {
  return makeError('MODEL_NOT_FOUND', '模型不存在或已被删除', detail);
}

/** 工具块未注册。 */
export function errToolNotFound(detail?: string): AppError {
  return makeError('TOOL_NOT_FOUND', '工具块未注册，无法执行', detail);
}

/** 任务被取消（不算失败，UI 静默处理）。 */
export function errCancelled(detail?: string): AppError {
  return makeError('CANCELLED', '操作已取消', detail);
}

/** 存储不可用（IndexedDB 打开失败/隐私模式受限）。 */
export function errStorageUnavailable(detail?: string): AppError {
  return makeError('STORAGE_UNAVAILABLE', '本地存储不可用，请检查浏览器设置', detail);
}

/** 未分类错误兜底。 */
export function errUnknown(detail?: string): AppError {
  return makeError('UNKNOWN', '发生未知错误，请重试', detail);
}

/**
 * 边界处错误归一化：任意 unknown 值转为 AppError。
 * - 已是 AppError 形状（含 code）→ 原样返回；
 * - Error 实例 → code=UNKNOWN，message 取固定兜底文案，detail=原始文本；
 * - 其他 → code=UNKNOWN。
 */
export function toAppError(value: unknown): AppError {
  if (isAppErrorLike(value)) {
    return value;
  }
  if (value instanceof Error) {
    return errUnknown(value.message);
  }
  if (typeof value === 'string' && value.length > 0) {
    return errUnknown(value);
  }
  return errUnknown();
}

/** 结构化判定：是否为 AppError 形状（鸭子类型，跨 worker 消息亦适用）。 */
export function isAppErrorLike(value: unknown): value is AppError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { message?: unknown }).message === 'string'
  );
}
