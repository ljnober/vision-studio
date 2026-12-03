/**
 * 图像资产持久化模块（T03 存储统一化后：二进制 / 元数据 / 缩略图三方分离）。
 *
 * 冻结签名零改动；内部改为「先文件、后元数据、再缩略图」：
 *   assertImageSupported + measureImage/createThumb → 生成纯元数据
 *   → BinaryPorts.putImageBlob → QueryPorts.upsertImageMetas → IDB thumbs 单事务
 * 任一步失败回滚已写文件与元数据；并发 4/批、进度钩子、取消、格式/体积校验语义不变。
 * 读 API 全部委托 BinaryPorts / QueryPorts，getThumbBlob 仍只读 IDB thumbs。
 */
import {
  IMPORT_CONCURRENCY,
  MAX_IMAGE_SIZE_BYTES,
  SUPPORTED_IMAGE_EXTENSIONS,
  SUPPORTED_IMAGE_MIME_TYPES,
} from '@shared/constants';
import { errFileTooLarge, errUnsupportedFormat, toAppError } from '@shared/errors';
import type {
  AppError,
  ImageAssetMeta,
  ImageId,
  ImageSourceId,
  ProjectId,
} from '@shared/types';
import type { ImageMetaRow } from '@shared/contracts/storage';
import { newId, nowIso } from '@shared/utils/id';
import { getDb, toPersistenceError as toPersistenceError } from './db';
import { getBinaryPorts, getQueryPorts } from './ports';
import { deleteImageCascade } from './deletion';
import { createThumb } from './thumbnail';

/** 支持的扩展名 → MIME 映射（file.type 缺失时按扩展名兜底）。 */
const EXTENSION_TO_MIME: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
};

/** 获取文件扩展名（小写、含点；无扩展名返回空串）。 */
function fileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');
  return dotIndex >= 0 ? fileName.slice(dotIndex).toLowerCase() : '';
}

/**
 * 图像文件校验：格式白名单（MIME 优先、扩展名兜底）+ 单图 ≤ MAX_IMAGE_SIZE_BYTES（50MB）。
 * 返回归一化后的 MIME 类型；格式不符抛 UNSUPPORTED_FORMAT，超限抛 FILE_TOO_LARGE。
 */
function assertImageSupported(file: File): string {
  const extension = fileExtension(file.name);
  const mimeOk =
    (file.type !== '' && SUPPORTED_IMAGE_MIME_TYPES.includes(file.type)) ||
    (file.type === '' && SUPPORTED_IMAGE_EXTENSIONS.includes(extension));
  if (!mimeOk) {
    throw errUnsupportedFormat(`${file.name}：type=${file.type || extension || '未知'}`);
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw errFileTooLarge(`${file.name}：${file.size} 字节 > 上限 ${MAX_IMAGE_SIZE_BYTES}`);
  }
  return file.type !== '' ? file.type : (EXTENSION_TO_MIME[extension] ?? 'application/octet-stream');
}

/** 解码图像并测得原始像素尺寸；解码失败抛 AppError{code:'UNSUPPORTED_FORMAT'}。 */
async function measureImage(file: File): Promise<{ width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw errUnsupportedFormat(`${file.name}：无法解码（${message}）`);
  }
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

/** 纯元数据 → 查询端口行（invalid=false，新增记录默认有效）。 */
function toMetaRow(meta: ImageAssetMeta): ImageMetaRow {
  return { ...meta, invalid: false };
}

/**
 * IDB 兼容镜像 + 缩略图写入（同事务）。
 * images store 只写纯元数据（绝不含 blob），仅供 frozen pipeline.worker 点查
 * getImageMeta / getImageBlob 使用；SQLite 仍是主线程列表/计数/筛选的唯一主查询源。
 */
async function writeImageMirror(meta: ImageAssetMeta, blob: Blob): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['images', 'thumbs'], 'readwrite');
  const images = tx.objectStore('images');
  const thumbs = tx.objectStore('thumbs');
  await images.put(meta);
  await thumbs.put({ id: meta.id, blob });
  await tx.done;
}

/**
 * 单图入库：校验（格式/≤50MB）→解码测尺寸→生成缩略图→
 * 文件（OPFS/降级 store）→ 元数据（QueryPorts）→ 缩略图（IDB 单事务）。
 * 任何一步失败回滚文件与元数据，并抛 AppError（原有错误码语义不变）。
 */
export async function putImage(
  input: { projectId: ProjectId; sourceId: ImageSourceId; file: File },
): Promise<ImageAssetMeta> {
  const { projectId, sourceId, file } = input;
  const mimeType = assertImageSupported(file);
  try {
    // 解码测尺寸与缩略图生成互不依赖，并行执行（各自独立解码位图）
    const [size, thumb] = await Promise.all([measureImage(file), createThumb(file)]);
    const meta: ImageAssetMeta = {
      id: newId(),
      projectId,
      sourceId,
      fileName: file.name,
      width: size.width,
      height: size.height,
      sizeBytes: file.size,
      mimeType,
      createdAt: nowIso(),
      thumbWidth: thumb.thumbWidth,
      thumbHeight: thumb.thumbHeight,
    };
    const binary = getBinaryPorts();
    // 固定顺序：先写文件；文件失败时不产生任何元数据
    await binary.putImageBlob(meta.id, file, file.size);
    try {
      await getQueryPorts().upsertImageMetas([toMetaRow(meta)]);
      await writeImageMirror(meta, thumb.blob);
    } catch (error) {
      // 跨存储无原子事务：回滚文件 + 元数据，失败不掩盖原始异常
      try {
        await binary.deleteImageBlob(meta.id);
      } catch {
        // 删除幂等，忽略清理异常
      }
      try {
        await getQueryPorts().deleteImageMetas([meta.id]);
      } catch {
        // 元数据可能尚未写入，忽略清理异常
      }
      throw error;
    }
    return meta;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 批量导入：每批 IMPORT_CONCURRENCY（4）张并发推进，不阻塞 UI；
 * 每张完成触发 onItemDone(done, total, currentFileName)。
 * signal 中止后不再开启新批次、未开始的文件静默跳过（CANCELLED 不算失败）；
 * 单张失败（格式/超限/解码）计入 failed，不中断其余文件。永不抛出。
 */
export async function importImages(
  projectId: ProjectId,
  files: File[],
  sourceId: ImageSourceId,
  hooks?: {
    onItemDone?: (done: number, total: number, current: string) => void;
    signal?: AbortSignal;
  },
): Promise<{ ok: ImageAssetMeta[]; failed: { file: File; error: AppError }[] }> {
  const signal = hooks?.signal;
  const onItemDone = hooks?.onItemDone;
  const ok: ImageAssetMeta[] = [];
  const failed: { file: File; error: AppError }[] = [];
  let done = 0;
  const total = files.length;

  /** 单张 worker：完成即推进度；失败进 failed 列表，绝不外抛。 */
  const worker = async (file: File): Promise<void> => {
    if (signal?.aborted === true) {
      return; // 已取消：剩余任务静默跳过
    }
    try {
      ok.push(await putImage({ projectId, sourceId, file }));
    } catch (error) {
      failed.push({ file, error: toAppError(error) });
    } finally {
      done += 1;
      onItemDone?.(done, total, file.name);
    }
  };

  for (let start = 0; start < total; start += IMPORT_CONCURRENCY) {
    if (signal?.aborted === true) {
      break; // 已取消：不再开启新批次，静默返回已完成部分
    }
    const batch = files.slice(start, start + IMPORT_CONCURRENCY);
    await Promise.all(batch.map((file) => worker(file)));
  }
  return { ok, failed };
}

/** 项目全部图像元数据（QueryPorts 全量语义，按 createdAt 降序）。 */
export async function listImageAssets(projectId: ProjectId): Promise<ImageAssetMeta[]> {
  try {
    return await getQueryPorts().listImageMetas(projectId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 按 id 取图像元数据（不含 Blob）；不存在返回 undefined。 */
export async function getImageMeta(id: ImageId): Promise<ImageAssetMeta | undefined> {
  try {
    return await getQueryPorts().getImageMeta(id);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 取图像原始 Blob；不存在抛 AppError{code:'IMAGE_NOT_FOUND'}。 */
export async function getImageBlob(id: ImageId): Promise<Blob> {
  try {
    return await getBinaryPorts().getImageBlob(id);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 取缩略图 Blob；不存在返回 undefined（thumbs 仍在 IndexedDB）。 */
export async function getThumbBlob(id: ImageId): Promise<Blob | undefined> {
  try {
    const db = await getDb();
    const record = await db.get('thumbs', id);
    return record === undefined ? undefined : record.blob;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 级联删除单张图像：委托 T04 的 deleteImageCascade（文件→元数据→IDB 残留）。 */
export async function deleteImage(id: ImageId): Promise<void> {
  await deleteImageCascade(id);
}

/** 项目图像计数（委托 QueryPorts）。 */
export async function countImages(projectId: ProjectId): Promise<number> {
  try {
    return await getQueryPorts().countImages(projectId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 某源下全部图像元数据（QueryPorts 全量语义，按 createdAt 降序）。
 * sourceDb 通过 re-export 透出本实现，避免双实现漂移。
 */
export async function listImagesBySource(sourceId: ImageSourceId): Promise<ImageAssetMeta[]> {
  try {
    return await getQueryPorts().listImageMetasBySource(sourceId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 某源下图像计数（委托 QueryPorts）。 */
export async function countImagesBySource(sourceId: ImageSourceId): Promise<number> {
  try {
    return await getQueryPorts().countImagesBySource(sourceId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}
