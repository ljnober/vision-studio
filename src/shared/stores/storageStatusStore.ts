/**
 * 存储状态展示 store（T05，架构 §3.6）。
 *
 * 只读地被 StorageStatusBanner 订阅；写入方为 bootstrap 的
 * onCapabilityChange / onStorageNotice 订阅与后台迁移、对账任务。
 * 本 store 不产生任何文案，仅承载状态快照；提示文案由订阅方在
 * 输出时刻经 i18n t() 解析，保证切换语言后新提示即为新语言。
 */
import { create } from 'zustand';
import type {
  CapabilityStatus,
  MigrationProgress,
  StorageNotice,
} from '@shared/contracts/storage';

/** §3.6 冻结接口：四个状态字段 + 四个 setter。 */
export interface StorageStatusStore {
  capability: CapabilityStatus | null;
  migration: MigrationProgress;
  invalidCount: number;
  notice: StorageNotice | null;
  setCapability(s: CapabilityStatus): void;
  setMigration(p: MigrationProgress): void;
  setInvalidCount(n: number): void;
  pushNotice(n: StorageNotice): void;
}

/** 迁移进度初值：从未启动迁移时的空快照。 */
const INITIAL_MIGRATION: MigrationProgress = {
  phase: 'idle',
  done: 0,
  total: 0,
  running: false,
  lastId: null,
};

/** zustand 单例（React 侧以 useStorageStatusStore(selector) 订阅）。 */
export const useStorageStatusStore = create<StorageStatusStore>()((set) => ({
  capability: null,
  migration: { ...INITIAL_MIGRATION },
  invalidCount: 0,
  notice: null,

  setCapability: (capability) => set({ capability }),
  setMigration: (migration) => set({ migration }),
  setInvalidCount: (invalidCount) => set({ invalidCount }),
  pushNotice: (notice) => set({ notice }),
}));

/**
 * 非 React 侧别名：bootstrap / banner 的事件回调通过
 * storageStatusStore.getState().setXxx(...) 写入，语义与 useStorageStatusStore 完全相同。
 */
export const storageStatusStore = useStorageStatusStore;
