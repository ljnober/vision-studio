/**
 * 应用偏好设置 store（T02，契约冻结签名 shared/contracts/stores.ts SettingsStore）。
 * persist → localStorage（键名 SETTINGS_STORAGE_KEY），全站唯一不入 IndexedDB 的持久化。
 * lastProjectId 双写 LAST_PROJECT_STORAGE_KEY，供 projectStore.init 独立恢复。
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import {
  LAST_PROJECT_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
} from '@shared/constants';
import type { ProjectId } from '@shared/types';
import type { SettingsStore } from '@shared/contracts/stores';

/** 上次使用的标注类别缺省值（与 DEFAULT_PROJECT_LABELS[0] 对齐）。 */
const DEFAULT_LABEL = '目标';

/**
 * useSettingsStore —— 应用偏好（localStorage 持久化）。
 * setLastProject：项目选中/切换时由 projectStore 调用；
 * setPreferWebGPU：设置开关；preferWebGPU=false 时 detectBackend 强制 wasm；
 * setLastLabel：标注页切换类别时同步。
 */
export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      lastProjectId: null,
      preferWebGPU: true,
      lastLabel: DEFAULT_LABEL,

      setLastProject: (id: ProjectId | null) => {
        set({ lastProjectId: id });
        // 双写独立键：projectStore.init 无需感知本 store 即可恢复
        try {
          if (id === null) {
            localStorage.removeItem(LAST_PROJECT_STORAGE_KEY);
          } else {
            localStorage.setItem(LAST_PROJECT_STORAGE_KEY, id);
          }
        } catch {
          // 隐私模式等 localStorage 不可用场景：静默降级为内存态
        }
      },
      setPreferWebGPU: (v: boolean) => set({ preferWebGPU: v }),
      setLastLabel: (l: string) => set({ lastLabel: l }),
    }),
    {
      name: SETTINGS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      // 仅持久化数据字段，action 与双写键不进序列化
      partialize: (s) => ({
        lastProjectId: s.lastProjectId,
        preferWebGPU: s.preferWebGPU,
        lastLabel: s.lastLabel,
      }),
    },
  ),
);
