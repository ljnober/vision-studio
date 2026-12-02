/**
 * 全局 UI store（T02，契约冻结签名 shared/contracts/stores.ts UiStore）。
 * 职责：Toast 队列 / Promise 化确认框 / OpenCV 与 ORT 后端运行时状态。
 * 错误文案不得在本文件产生，调用方必须传入 messages.ts 收敛的文案。
 */
import { create } from 'zustand';
import { newId } from '@shared/utils/id';
import type { ToastItem, UiStore } from '@shared/contracts/stores';

/** 单条 Toast 自动消失时长（ms）。 */
const TOAST_AUTO_HIDE_MS = 3500;
/** Toast 队列上限：超限丢弃最早条目，防止异常循环刷屏。 */
const MAX_TOASTS = 5;

/**
 * useUiStore —— 全局 UI 状态。
 * toast()：入队一条提示（默认 success）；
 * confirm()：Promise 化确认框，ConfirmDialog 挂载后消费 confirmState.resolve；
 * setCvStatus()/setOrtBackend()：引擎加载器经事件/直接调用上报运行时状态。
 */
export const useUiStore = create<UiStore>()((set, get) => ({
  toasts: [],
  confirmState: null,
  cvStatus: 'idle',
  cvProgress: 0,
  ortBackend: 'uninitialized',

  toast: (message, severity = 'success') => {
    const item: ToastItem = { id: newId(), message, severity };
    set((s) => ({
      // 超限丢最早的，保持最新提示可见
      toasts: [...s.toasts.slice(-(MAX_TOASTS - 1)), item],
    }));
  },

  confirm: (opts) =>
    new Promise<boolean>((resolve) => {
      // 已有确认框未决时，按取消结算旧请求，保证 Promise 不悬挂
      const prev = get().confirmState;
      if (prev) {
        prev.resolve(false);
      }
      set({
        confirmState: {
          title: opts.title,
          content: opts.content,
          confirmText: opts.confirmText,
          destructive: opts.destructive === true,
          resolve,
        },
      });
    }),

  setCvStatus: (s, progress) =>
    set((prev) => ({
      cvStatus: s,
      // progress 缺省时保留原值（loading 阶段 0~100 推进；ready/error 归零）
      cvProgress: progress ?? (s === 'loading' ? prev.cvProgress : 0),
    })),

  setOrtBackend: (b) => set({ ortBackend: b }),
}));

/** 关闭并移除一条 Toast（ToastHost onClose 回调）。 */
export function dismissToast(id: string): void {
  useUiStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

/** 结算确认框：ok=true 确认 / false 取消（ConfirmDialog 专用）。 */
export function settleConfirm(ok: boolean): void {
  const state = useUiStore.getState().confirmState;
  if (state) {
    state.resolve(ok);
    useUiStore.setState({ confirmState: null });
  }
}

export { TOAST_AUTO_HIDE_MS };
