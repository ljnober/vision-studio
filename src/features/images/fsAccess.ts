/**
 * fsAccess —— 图像文件选择封装（T10）。
 * 优先 File System Access API（showOpenFilePicker 多选 / showDirectoryPicker 整目录递归导入），
 * 不支持的环境（Firefox / 旧 Safari / 非安全上下文）自动降级 input[type=file][multiple]。
 * 本文件是 UI 与 File System Access API 之间的唯一隔离层：TS 类型自足声明，不引额外依赖。
 * 用户取消一律返回空数组（不静默弹第二个选择器）。
 */
import { SUPPORTED_IMAGE_EXTENSIONS, SUPPORTED_IMAGE_MIME_TYPES } from '@shared/constants';
import { t } from '@shared/i18n';

/** 选择途径：FS Access 单文件多选 / FS Access 目录 / input 降级。 */
export type ImagePickVia = 'file-picker' | 'directory-picker' | 'input-fallback';

/** 选择结果：files 交 uploadFiles 消费；via 仅供调试与提示。 */
export interface ImagePickResult {
  files: File[];
  via: ImagePickVia;
}

/** 目录递归扫描深度上限（防符号链接环/超深目录拖慢导入）。 */
const MAX_SCAN_DEPTH = 8;
/** input 降级模式聚焦回来后的取消判定延迟（ms）。 */
const INPUT_CANCEL_CHECK_MS = 500;

/** FS Access 类型自足声明（TS DOM lib 未收录 picker 入口）。 */
interface FsFileHandle {
  kind: 'file';
  getFile(): Promise<File>;
}
interface FsDirectoryHandle {
  kind: 'directory';
  values(): AsyncIterableIterator<FsFileHandle | FsDirectoryHandle>;
}
interface FsOpenPickerOptions {
  multiple?: boolean;
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
}
interface FsPickerWindow {
  showOpenFilePicker?: (options?: FsOpenPickerOptions) => Promise<Array<FsFileHandle | FsDirectoryHandle>>;
  showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FsDirectoryHandle>;
}

/** picker 接受的图像类型（与 SUPPORTED_IMAGE_* 白名单一致）。 */
const PICKER_ACCEPT: Record<string, string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/bmp': ['.bmp'],
  'image/webp': ['.webp'],
};
/** input 降级 accept 属性值。 */
const INPUT_ACCEPT = 'image/jpeg,image/png,image/bmp,image/webp,.jpg,.jpeg,.png,.bmp,.webp';

/** File System Access API 是否可用（安全上下文 + Chromium 系）。 */
export function isFsAccessAvailable(): boolean {
  const w = window as unknown as FsPickerWindow;
  return typeof w.showOpenFilePicker === 'function' || typeof w.showDirectoryPicker === 'function';
}

/** 用户取消 picker 抛出的 DOMException 判定。 */
function isUserAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** 按扩展名/MIME 判定是否受支持图像（与入库白名单口径一致，提前滤掉无关文件）。 */
function isSupportedImageFile(file: File): boolean {
  if (file.type !== '' && SUPPORTED_IMAGE_MIME_TYPES.includes(file.type)) {
    return true;
  }
  const dotIndex = file.name.lastIndexOf('.');
  if (dotIndex < 0) {
    return false;
  }
  const ext = file.name.slice(dotIndex).toLowerCase();
  return SUPPORTED_IMAGE_EXTENSIONS.includes(ext);
}

/** FS Access 单文件多选；取消返回空数组。 */
async function pickViaOpenFilePicker(): Promise<File[]> {
  const w = window as unknown as FsPickerWindow;
  if (typeof w.showOpenFilePicker !== 'function') {
    return [];
  }
  try {
    const handles = await w.showOpenFilePicker({
      multiple: true,
      // 类型描述随界面语言实时解析（非 React 调用点，全局 t()）
      types: [{ description: t('images.fsTypeDescription'), accept: PICKER_ACCEPT }],
    });
    const files: File[] = [];
    for (const handle of handles) {
      if (handle.kind === 'file') {
        files.push(await handle.getFile());
      }
    }
    return files;
  } catch (error) {
    if (isUserAbort(error)) {
      return [];
    }
    throw error;
  }
}

/** FS Access 目录导入：递归收集白名单图像，其他文件静默跳过；取消返回空数组。 */
async function pickViaDirectoryPicker(): Promise<File[]> {
  const w = window as unknown as FsPickerWindow;
  if (typeof w.showDirectoryPicker !== 'function') {
    return [];
  }
  let dir: FsDirectoryHandle;
  try {
    dir = await w.showDirectoryPicker({ mode: 'read' });
  } catch (error) {
    if (isUserAbort(error)) {
      return [];
    }
    throw error;
  }
  const files: File[] = [];
  await collectImagesFromDirectory(dir, files, 0);
  return files;
}

/** 递归遍历目录句柄收集图像文件（深度受限）。 */
async function collectImagesFromDirectory(
  dir: FsDirectoryHandle,
  out: File[],
  depth: number,
): Promise<void> {
  if (depth > MAX_SCAN_DEPTH) {
    return;
  }
  for await (const entry of dir.values()) {
    if (entry.kind === 'file' && typeof entry.getFile === 'function') {
      const file = await entry.getFile();
      if (isSupportedImageFile(file)) {
        out.push(file);
      }
    } else if (entry.kind === 'directory') {
      await collectImagesFromDirectory(entry, out, depth + 1);
    }
  }
}

/** input[type=file] 降级：change 结算；聚焦回来仍未选择按取消兜底。 */
function pickViaInput(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = INPUT_ACCEPT;
    input.multiple = true;
    input.style.display = 'none';
    let settled = false;
    const settle = (files: File[]): void => {
      if (settled) {
        return;
      }
      settled = true;
      window.removeEventListener('focus', onFocus);
      input.remove();
      resolve(files);
    };
    function onFocus(): void {
      // change 事件先于/晚于 focus 到达存在浏览器差异：延迟后再判定
      window.setTimeout(() => {
        if (!settled && input.files !== null && input.files.length === 0) {
          settle([]);
        }
      }, INPUT_CANCEL_CHECK_MS);
    }
    input.addEventListener('change', () => settle(Array.from(input.files ?? [])));
    window.addEventListener('focus', onFocus);
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * 打开图像选择器（上传入口统一走这里）：
 * - prefer='directory' 且支持 FS Access → 整目录递归导入；
 * - 支持 showOpenFilePicker → 多选文件；
 * - 其余环境 → input[multiple] 降级。
 * 用户取消返回 { files: [], via }；异常向上抛出由调用方 toast。
 */
export async function pickImages(prefer: 'files' | 'directory' = 'files'): Promise<ImagePickResult> {
  const w = window as unknown as FsPickerWindow;
  if (prefer === 'directory' && typeof w.showDirectoryPicker === 'function') {
    const files = await pickViaDirectoryPicker();
    return { files, via: 'directory-picker' };
  }
  if (typeof w.showOpenFilePicker === 'function') {
    const files = await pickViaOpenFilePicker();
    return { files, via: 'file-picker' };
  }
  const files = await pickViaInput();
  return { files, via: 'input-fallback' };
}
