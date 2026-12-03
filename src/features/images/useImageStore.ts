/**
 * useImageStore —— 图像 store（T10，契约冻结签名 shared/contracts/stores.ts ImageStore）。
 * 职责：当前项目的图像列表（createdAt 降序）、选中态、上传进度、objectURL 工厂。
 * 红线：组件禁止直接触碰 IndexedDB，本 store 是 @persistence 图像 API 的唯一消费层；
 * 错误一律经 uiStore.toast 消费 AppError.message，文案取 messages.ts 收敛常量。
 * 当前项目上下文取自 settingsStore.lastProjectId（projectStore 落地后由其 selectProject
 * 显式调 loadForProject/clear，本页挂载 effect 亦会兜底加载，二者幂等）。
 */
import { create } from 'zustand';
import {
  deleteImage,
  getImageBlob,
  getThumbBlob,
  importImages,
  listImageAssets,
  refreshStats,
} from '@persistence';
import { toAppError } from '@shared/errors';
import type { ImageId, ProjectId } from '@shared/types';
import type { ImageStore } from '@shared/contracts/stores';
import { MESSAGES, msgImportItemFailed, msgImportSummary } from '@shared/constants/messages';
import { t } from '@shared/i18n';
import { useSettingsStore } from '@shared/stores/settingsStore';
import { useUiStore } from '@shared/stores/uiStore';

/** 上传完成后进度条停留时长（ms），让用户看清汇总再消失。 */
const UPLOAD_BAR_LINGER_MS = 2500;

/** 最近一次 loadForProject 的项目 id（模块级，用于切换竞态时丢弃过期结果）。 */
let lastLoadedProjectId: ProjectId | null = null;
/** 上传会话序号：lingering 定时器只清理自己那一轮的进度条。 */
let uploadSeq = 0;

/** 取图像原始 Blob 并转为 objectURL（loadThumbUrl 缺缩略图时的兜底复用）。 */
async function createOriginalUrl(id: ImageId): Promise<string> {
  const blob = await getImageBlob(id);
  return URL.createObjectURL(blob);
}

/**
 * useImageStore —— 图像状态（全局单例 store）。
 * - loadForProject：载入项目图像列表（竞态：晚返回的旧项目结果被丢弃）；
 * - uploadFiles：批量导入，进度写 upload，逐张失败明细 toast，结束 toast 汇总；
 * - removeImage：uiStore.confirm 二次确认（连带标注文案 CONFIRM_DELETE_IMAGE）→
 *   deleteImage 级联 → 本地剔除 → refreshStats 保持项目统计最新；
 * - loadOriginalUrl/loadThumbUrl：返回 objectURL，组件负责 revokeObjectURL；
 * - clear：切项目时由 projectStore.selectProject 调用，清空全部状态。
 */
export const useImageStore = create<ImageStore>()((set, get) => ({
  images: [],
  selectedId: null,
  status: 'idle',
  upload: null,

  loadForProject: async (projectId) => {
    // 记录切换前的上下文（R-07 跨项目取图防护）：
    // previousProjectId = 当前 selectedId 所属的项目；previousSelectedId = 当时的选中图。
    const previousProjectId = lastLoadedProjectId;
    const previousSelectedId = get().selectedId;
    // 同一项目重载（如从「图像源」页返回）保留选中态；切到别的项目则即刻清空。
    const sameProject = previousProjectId === projectId && previousSelectedId !== null;
    lastLoadedProjectId = projectId;
    set({
      status: 'loading',
      upload: null,
      // 切项目即刻清空：旧 selectedId 属于上一个项目，若保留到新列表载入完成，
      // 会出现「用项目 A 的图像 id 跑项目 B 的流水线」的跨项目取图。
      selectedId: sameProject ? previousSelectedId : null,
    });
    try {
      const images = await listImageAssets(projectId);
      // 已切到其他项目：丢弃过期结果
      if (lastLoadedProjectId !== projectId) {
        return;
      }
      // 归属复核：仅当保留的选中图确实还在本项目列表中时才继续选中，
      // 否则保持 null（不得跨项目取图）。
      const selectedId =
        sameProject && images.some((img) => img.id === previousSelectedId)
          ? previousSelectedId
          : null;
      set({ images, selectedId, status: 'ready' });
    } catch (error) {
      if (lastLoadedProjectId !== projectId) {
        return;
      }
      set({ status: 'error' });
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  uploadFiles: async (files) => {
    const arr = Array.isArray(files) ? files : Array.from(files);
    const projectId = useSettingsStore.getState().lastProjectId;
    const toast = useUiStore.getState().toast;
    if (projectId === null) {
      toast(MESSAGES.PROJECT_NOT_SELECTED, 'warning');
      return;
    }
    if (arr.length === 0) {
      return;
    }
    const seq = ++uploadSeq;
    set({ upload: { done: 0, total: arr.length, failed: 0 } });
    try {
      const { ok, failed } = await importImages(projectId, arr, {
        onItemDone: (done, total) => {
          // 失败明细在导入结束后随结果一次性上报；进度阶段只推进 done/total
          set({ upload: { done, total, failed: get().upload?.failed ?? 0 } });
        },
      });
      set({ upload: { done: ok.length + failed.length, total: arr.length, failed: failed.length } });
      for (const item of failed) {
        toast(msgImportItemFailed(item.file.name, item.error.message), 'error');
      }
      if (ok.length > 0) {
        try {
          const images = await listImageAssets(projectId);
          if (lastLoadedProjectId === projectId) {
            set({ images });
          }
        } catch {
          // 列表刷新失败不打断汇总提示：下次进入页面会重新加载
        }
      }
      toast(
        msgImportSummary(ok.length, failed.length),
        failed.length === 0 ? 'success' : ok.length > 0 ? 'warning' : 'error',
      );
    } catch (error) {
      // importImages 契约永不抛出；此处防御引擎层意外异常
      toast(toAppError(error).message, 'error');
    } finally {
      window.setTimeout(() => {
        if (uploadSeq === seq) {
          set({ upload: null });
        }
      }, UPLOAD_BAR_LINGER_MS);
    }
  },

  removeImage: async (id) => {
    // 删除经全局确认框二次确认（连带标注；按钮文案调用时刻解析当前语言）
    const confirmed = await useUiStore.getState().confirm({
      title: MESSAGES.CONFIRM_DELETE_IMAGE,
      confirmText: t('common.delete'),
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    const projectId = useSettingsStore.getState().lastProjectId;
    try {
      await deleteImage(id);
      set((s) => ({
        images: s.images.filter((img) => img.id !== id),
        selectedId: s.selectedId === id ? null : s.selectedId,
      }));
      useUiStore.getState().toast(MESSAGES.IMAGE_DELETED);
      if (projectId !== null) {
        // 项目统计（imageCount/annotationCount）回写 IndexedDB；projectStore 下次读取即最新
        await refreshStats(projectId);
      }
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  selectImage: (id) => set({ selectedId: id }),

  loadOriginalUrl: async (id) => createOriginalUrl(id),

  loadThumbUrl: async (id) => {
    const thumb = await getThumbBlob(id);
    // 缩略图缺失（异常数据兜底）：退回原图 objectURL，保证格子可见
    return thumb !== undefined ? URL.createObjectURL(thumb) : createOriginalUrl(id);
  },

  clear: () => {
    lastLoadedProjectId = null;
    uploadSeq += 1; // 使 lingering 定时器失效
    set({ images: [], selectedId: null, status: 'idle', upload: null });
  },
}));
