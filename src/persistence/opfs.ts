/**
 * OPFS 二进制文件操作（T02，架构 §3.3 / §3.6）。
 *
 * 目录约定：navigator.storage.getDirectory()/vision-studio/{images,models,tmp}
 * - images/<encodeURIComponent(id)>：原图，读取直接返回 getFile() 的 File（零堆拷贝）；
 * - models/<encodeURIComponent(id)>.onnx：模型字节，仅推理路径 arrayBuffer()；
 * - tmp/<uuid>.part：未完成写入，成功提交后删除，异常 finally 无条件清理。
 *
 * 所有流写入都逐块 write()，绝不把完整文件累积为 Uint8Array；覆盖写先把流写入
 * part，再流式复制 part→目标，避免半截文件覆盖已有的完好文件。
 */
import { errStorageUnavailable } from '@shared/errors';
import { newId } from '@shared/utils/id';
import { toStorageError } from './db';

/** 应用私有根目录名。 */
const APP_DIR = 'vision-studio';

/** 判断是否为 AbortError（取消异常必须原样上抛，不归一化为 AppError）。 */
function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** TS 5.7 lib.dom 未声明目录异步迭代器，运行时浏览器均已支持 entries()。 */
interface AsyncIterableDirectoryHandle {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
}

/** 把分块 Uint8Array 转成独立的 ArrayBuffer（避免 SharedArrayBuffer 类型不兼容）。 */
function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
}

/** id → OPFS 文件名（内置模型 id 含冒号，必须编码）。 */
export function opfsKey(id: string): string {
  return encodeURIComponent(id);
}

/** 获取浏览器 OPFS 根句柄；环境不支持/非安全上下文/被拒绝时返回 null。 */
export async function getOpfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (typeof navigator === 'undefined' || globalThis.isSecureContext === false) {
      return null;
    }
    if (typeof navigator.storage?.getDirectory !== 'function') {
      return null;
    }
    return await navigator.storage.getDirectory();
  } catch {
    return null;
  }
}

/**
 * 确保应用根目录与 images/models/tmp 三个子目录存在。
 * 返回 vision-studio 目录句柄；任一步失败返回 null（由调用方走降级 store）。
 */
export async function ensureDirs(): Promise<FileSystemDirectoryHandle | null> {
  const root = await getOpfsRoot();
  if (root === null) {
    return null;
  }
  try {
    const appDir = await root.getDirectoryHandle(APP_DIR, { create: true });
    await appDir.getDirectoryHandle('images', { create: true });
    await appDir.getDirectoryHandle('models', { create: true });
    await appDir.getDirectoryHandle('tmp', { create: true });
    return appDir;
  } catch {
    return null;
  }
}

/** 解析 path（形如 images/<key>）为目录句柄 + 文件名 + 可选文件句柄。 */
async function resolveFileHandle(
  path: string,
  create: boolean,
): Promise<{ dir: FileSystemDirectoryHandle; name: string; handle: FileSystemFileHandle | null }> {
  const segments = path.split('/').filter((segment) => segment.length > 0);
  if (segments.length !== 2) {
    throw errStorageUnavailable(`OPFS_INVALID_PATH: ${path}`);
  }
  const appDir = await ensureDirs();
  if (appDir === null) {
    throw errStorageUnavailable('OPFS_UNAVAILABLE');
  }
  let dir = appDir;
  for (const segment of segments.slice(0, -1)) {
    dir = await dir.getDirectoryHandle(segment, { create });
  }
  const name = segments[segments.length - 1] ?? '';
  let handle: FileSystemFileHandle | null = null;
  try {
    handle = create
      ? await dir.getFileHandle(name, { create: true })
      : await dir.getFileHandle(name);
  } catch (error) {
    if (create) {
      throw toStorageError(error);
    }
    // 文件不存在是正常情况（幂等删除 / 存在性检查）
    handle = null;
  }
  return { dir, name, handle };
}

/** 判断文件是否存在；OPFS 整体不可用时也返回 false。 */
export async function hasOpfs(path: string): Promise<boolean> {
  try {
    const { handle } = await resolveFileHandle(path, false);
    return handle !== null;
  } catch {
    return false;
  }
}

/**
 * 流式写入单个文件（内部原语）：createWritable({keepExistingData:false}) → 逐块写 → close。
 * 异常时 abort() 并向上抛出（AbortError 原样，其余经 toStorageError 归一化）。
 */
async function writeDirect(
  path: string,
  body: ReadableStream<Uint8Array>,
  onChunk?: (received: number) => void,
): Promise<number> {
  const { handle } = await resolveFileHandle(path, true);
  if (handle === null) {
    throw errStorageUnavailable(`OPFS_FILE_HANDLE_MISSING: ${path}`);
  }
  const writable = await handle.createWritable({ keepExistingData: false });
  const reader = body.getReader();
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined || value.byteLength === 0) {
        continue;
      }
      await writable.write(toArrayBuffer(value));
      received += value.byteLength;
      onChunk?.(received);
    }
    await writable.close();
    return received;
  } catch (error) {
    try {
      await writable.abort();
    } catch {
      // 写入流可能已关闭/中止，忽略重复 abort
    }
    if (isAbortError(error)) {
      throw error;
    }
    throw toStorageError(error);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // reader 已释放时忽略
    }
  }
}

/** 流式复制 OPFS 内部文件（part → 最终路径），不经过 JS 堆大数组。 */
async function copyWithinOpfs(fromPath: string, toPath: string): Promise<void> {
  const { handle } = await resolveFileHandle(fromPath, false);
  if (handle === null) {
    throw errStorageUnavailable(`OPFS_PART_NOT_FOUND: ${fromPath}`);
  }
  const file = await handle.getFile();
  await writeDirect(toPath, file.stream());
}

/**
 * 写文件：新文件直接流式写；已有文件（内置模型重下）先写 tmp/<uuid>.part，
 * 成功后删旧文件、流式复制 part→目标；任何异常都会 abort 并清理 part。
 */
export async function writeStreamToOpfs(
  path: string,
  body: ReadableStream<Uint8Array>,
  onChunk?: (received: number) => void,
): Promise<number> {
  const existed = await hasOpfs(path);
  if (!existed) {
    try {
      return await writeDirect(path, body, onChunk);
    } catch (error) {
      // 半截文件不可留；失败清理与「先文件后元数据」的回滚约定一致
      await removeOpfs(path);
      throw error;
    }
  }

  const partPath = `tmp/${newId()}.part`;
  try {
    const written = await writeDirect(partPath, body, onChunk);
    await removeOpfs(path);
    await copyWithinOpfs(partPath, path);
    return written;
  } finally {
    await removeOpfs(partPath);
  }
}

/** 读原图/模型为 Blob（File 是 Blob 子类）；不调用 arrayBuffer()，无 JS 堆拷贝。 */
export async function readOpfsBlob(path: string): Promise<Blob> {
  const { handle } = await resolveFileHandle(path, false);
  if (handle === null) {
    throw errStorageUnavailable(`OPFS_FILE_NOT_FOUND: ${path}`);
  }
  try {
    return await handle.getFile();
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw toStorageError(error);
  }
}

/** 读模型字节为 Uint8Array；仅推理路径使用（ORT 契约要求）。 */
export async function readOpfsBytes(path: string): Promise<Uint8Array> {
  try {
    const blob = await readOpfsBlob(path);
    return new Uint8Array(await blob.arrayBuffer());
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw toStorageError(error);
  }
}

/** 幂等删除单个 OPFS 文件；文件不存在、目录不存在均静默返回。 */
export async function removeOpfs(path: string): Promise<void> {
  const segments = path.split('/').filter((segment) => segment.length > 0);
  if (segments.length !== 2) {
    return;
  }
  const appDir = await ensureDirs();
  if (appDir === null) {
    return;
  }
  let dir = appDir;
  for (const segment of segments.slice(0, -1)) {
    try {
      dir = await dir.getDirectoryHandle(segment, { create: false });
    } catch {
      return;
    }
  }
  try {
    await dir.removeEntry(segments[segments.length - 1] ?? '');
  } catch (error) {
    // NotFoundError 即幂等成功
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      return;
    }
    throw toStorageError(error);
  }
}

/** 列出目录下所有文件对应的原始 id（解码 encodeURIComponent，去掉 .onnx 后缀）。 */
export async function listOpfsIds(dir: 'images' | 'models'): Promise<string[]> {
  const appDir = await ensureDirs();
  if (appDir === null) {
    return [];
  }
  let target: FileSystemDirectoryHandle;
  try {
    target = await appDir.getDirectoryHandle(dir, { create: false });
  } catch {
    return [];
  }

  const ids: string[] = [];
  const iterable = target as FileSystemDirectoryHandle & AsyncIterableDirectoryHandle;
  try {
    for await (const [key, handle] of iterable.entries()) {
      if (handle.kind !== 'file' || key.endsWith('.part')) {
        continue;
      }
      const raw = dir === 'models' && key.endsWith('.onnx') ? key.slice(0, -'.onnx'.length) : key;
      try {
        ids.push(decodeURIComponent(raw));
      } catch {
        // 非法编码的历史文件名保留原样，交对账处理
        ids.push(raw);
      }
    }
  } catch (error) {
    throw toStorageError(error);
  }
  return ids;
}
