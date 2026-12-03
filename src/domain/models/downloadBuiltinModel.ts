/**
 * 内置模型下载服务：从 HuggingFace resolve URL 拉取 ONNX 字节，
 * 流式落盘 + 进度回调 + AbortSignal 取消 + 体积/偏差校验，然后写入
 * 全局缓存（IndexedDB models store 纯元数据，projectId=BUILTIN_PROJECT_ID），
 * 跨会话复用。
 *
 * 红线：只在本模块直连网络；组件不自行 fetch；错误一律 AppError。
 * 响应体直接交给 saveBuiltinModelStream 逐块写，不再累积为 Uint8Array[] 后整体移交。
 */
import { MAX_MODEL_SIZE_BYTES } from '@shared/constants';
import { errFileTooLarge, errUnknown, toAppError } from '@shared/errors';
import type { ModelMeta } from '@shared/types';
import { getModelMeta, saveBuiltinModelStream } from '@persistence';
import { builtinModelUrl } from './builtinModels';
import type { BuiltinModelSpec } from './builtinModels';

/** 进度回调：fraction ∈ [0,1]。 */
export type DownloadProgress = (fraction: number) => void;

/** 下载结果：模型元数据 + 是否本次真实下载（false=命中缓存）。 */
export interface DownloadResult {
  meta: ModelMeta;
  downloaded: boolean;
}

/** 忽略 AbortError：取消场景由调用方按 signal 状态判定，不弹错误 toast。 */
function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** fetch 阶段的错误归一化（HTTP 状态码错误在调用处直接抛）。 */
function toDownloadError(error: unknown): never {
  if (isAbort(error)) {
    throw error;
  }
  const message = error instanceof Error ? error.message : String(error);
  throw errUnknown(`模型下载失败：${message}`);
}

/**
 * 确保内置模型已缓存：命中 getModelMeta 直接返回；否则下载 → 流式落盘 → 校验 → 入库。
 * signal 取消时向上传播 AbortError（调用方静默处理）；缓存命中语义完全不变。
 */
export async function ensureBuiltinModel(
  spec: BuiltinModelSpec,
  signal: AbortSignal,
  onProgress?: DownloadProgress,
): Promise<DownloadResult> {
  const cached = await getModelMeta(spec.id);
  if (cached !== undefined) {
    onProgress?.(1);
    return { meta: cached, downloaded: false };
  }

  let response: Response;
  try {
    response = await fetch(builtinModelUrl(spec), { signal });
  } catch (error) {
    return toDownloadError(error);
  }
  if (!response.ok) {
    throw errUnknown(`模型下载失败：HTTP ${response.status} ${response.statusText}`);
  }

  // 响应头声明的体积明显超限则快速失败（真实写入后仍会二次校验）
  const headerLength = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(headerLength) && headerLength > MAX_MODEL_SIZE_BYTES) {
    throw errFileTooLarge(`模型文件 ${headerLength} 字节 > 上限 ${MAX_MODEL_SIZE_BYTES}`);
  }
  if (response.body === null) {
    throw errUnknown('模型下载失败：响应体为空');
  }

  let meta: ModelMeta;
  try {
    meta = await saveBuiltinModelStream({
      spec,
      body: response.body,
      expectedBytes: spec.sizeBytes,
      onProgress,
      signal,
    });
  } catch (error) {
    if (isAbort(error)) {
      throw error;
    }
    throw toAppError(error);
  }
  return { meta, downloaded: true };
}
