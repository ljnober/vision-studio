/**
 * useBatchRunStore —— 批量运行（播放器式）共享状态 store（gallery 功能新增）。
 *
 * 职责：仅承载 BatchRunBar / ImageGalleryStrip 共享的批量运行状态与简单 setter；
 * 运行流程编排（状态机推进、引擎调用）见 useBatchRunController.ts。
 * 红线：store 不持有 objectURL（缩略图 URL 由组件懒加载并自行 revoke）。
 *
 * 字段语义：
 * - mode：idle=未运行；running-single=单张运行中；running-continuous=连续运行中；paused=暂停挂起；
 * - currentIndex：当前批量位置（gallery 列表下标，-1=未定位；随点击/运行/跳转/循环推进同步）；
 * - stopReason：进行中/挂起中批量运行的目标终点（loop=无限循环；end=到列表尾停止；
 *   first=回绕到列表头跑完第一张停止）；paused 挂起时保留该值供「继续」恢复；
 * - pauseRequested / stopRequested：暂停/停止请求标记
 *   （暂停=跑完当前张生效；停止=立即 cancel 生效，由当前张的结算收尾退出）；
 * - activeImageId：正在运行的一张（gallery 运行中边框指示）；
 * - lastDoneImageId：最近一张成功完成的图（gallery 完成标记指示）。
 */
import { create } from 'zustand';
import type { ImageId } from '@shared/types';

/** 批量运行模式。 */
export type BatchRunMode = 'idle' | 'running-single' | 'running-continuous' | 'paused';

/** 连续运行的终点类型：loop=无限循环；end=跑到列表最后一张停止；first=回绕跑完第一张停止。 */
export type BatchStopReason = 'loop' | 'end' | 'first';

/** 批量运行共享状态（非冻结契约，gallery 功能私有）。 */
interface BatchRunState {
  mode: BatchRunMode;
  currentIndex: number;
  stopReason: BatchStopReason | null;
  pauseRequested: boolean;
  stopRequested: boolean;
  activeImageId: ImageId | null;
  lastDoneImageId: ImageId | null;
  setMode: (mode: BatchRunMode) => void;
  setCurrentIndex: (index: number) => void;
  setStopReason: (reason: BatchStopReason | null) => void;
  setPauseRequested: (v: boolean) => void;
  setStopRequested: (v: boolean) => void;
  setActiveImageId: (id: ImageId | null) => void;
  setLastDoneImageId: (id: ImageId | null) => void;
}

/**
 * useBatchRunStore —— 批量运行状态（全局单例 store）。
 * 只做字段读写；所有跨字段的状态机推进收敛在 useBatchRunController。
 */
export const useBatchRunStore = create<BatchRunState>()((set) => ({
  mode: 'idle',
  currentIndex: -1,
  stopReason: null,
  pauseRequested: false,
  stopRequested: false,
  activeImageId: null,
  lastDoneImageId: null,
  setMode: (mode) => set({ mode }),
  setCurrentIndex: (currentIndex) => set({ currentIndex }),
  setStopReason: (stopReason) => set({ stopReason }),
  setPauseRequested: (pauseRequested) => set({ pauseRequested }),
  setStopRequested: (stopRequested) => set({ stopRequested }),
  setActiveImageId: (activeImageId) => set({ activeImageId }),
  setLastDoneImageId: (lastDoneImageId) => set({ lastDoneImageId }),
}));
