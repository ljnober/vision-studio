/**
 * 内置模型下载服务：从 HuggingFace resolve URL 拉取 ONNX 字节，
 * 流式进度回调 + AbortSignal 取消 + 体积上限校验，然后经 @persistence 写入
 * 全局缓存（IndexedDB models store，projectId=BUILTIN_PROJECT_ID），跨会话复用。
 *
 * 红线：只在本模块直连网络；组件不自行 fetch；错误一律 AppError。
 */
import { MAX_MODEL_SIZE_BYTES } from '@shared/constants';
import { errFileTooLarge, errInvalidParams, errUnknown } from '@shared/errors';
import { getModelMeta, saveBuiltinModel } from '@persistence';
import type { ModelMeta } from '@shared/types';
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

function toDownloadError(error: unknown): never {
  if (isAbort(error)) {
    throw error;
  }
  const message = error instanceof Error ? error.message : String(error);
  throw errUnknown(`模型下载失败：${message}`);
}

/**
 * 流式读取 Response.Body → Uint8Array；content-length 已知时按块上报进度，
 * 未知时按累计字节/预期大小粗估（封顶 0.99，完成后显式 1）。
 */
async function readBody(
  response: Response,
  expectedBytes: number,
  signal: AbortSignal,
  onProgress?: DownloadProgress,
): Promise<Uint8Array> {
  const headerLength = Number(response.headers.get('content-length') ?? 0);
  const total = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : expectedBytes;
  if (total > MAX_MODEL_SIZE_BYTES) {
    throw errFileTooLarge(`模型文件 ${total} 字节 > 上限 ${MAX_MODEL_SIZE_BYTES}`);
  }

  if (response.body === null) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_MODEL_SIZE_BYTES) {
      throw errFileTooLarge(`模型文件 ${bytes.byteLength} 字节 > 上限 ${MAX_MODEL_SIZE_BYTES}`);
    }
    onProgress?.(1);
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      if (signal.aborted) {
        throw new DOMException('aborted', 'AbortError');
      }
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined) {
        continue;
      }
      received += value.byteLength;
      if (received > MAX_MODEL_SIZE_BYTES) {
        throw errFileTooLarge(`模型下载 ${received} 字节 > 上限 ${MAX_MODEL_SIZE_BYTES}`);
      }
      chunks.push(value);
      onProgress?.(Math.min(0.99, total > 0 ? received / total : received / expectedBytes));
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (bytes.byteLength === 0) {
    throw errInvalidParams('下载到的模型文件为空');
  }
  onProgress?.(1);
  return bytes;
}

/**
 * 确保内置模型已缓存：命中 getModelMeta 直接返回；否则下载 → 校验 → 入库。
 * signal 取消时向上传播 AbortError（调用方静默处理）。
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

  let bytes: Uint8Array;
  try {
    bytes = await readBody(response, spec.sizeBytes, signal, onProgress);
  } catch (error) {
    return toDownloadError(error);
  }
  // 体积与目录偏差过大：疑似下载到错误内容（如 LFS 指针页），拒绝入库
  if (Math.abs(bytes.byteLength - spec.sizeBytes) / spec.sizeBytes > 0.1) {
    throw errInvalidParams(
      `下载文件大小异常：${bytes.byteLength} 字节，预期约 ${spec.sizeBytes} 字节`,
    );
  }

  const meta = await saveBuiltinModel(spec, bytes);
  return { meta, downloaded: true };
}
