/**
 * App.tsx —— 应用外壳（T02）。
 * 结构：ThemeManager 包裹 AppShell；AppShell = AppBar + Sidebar + Router + 全局浮层。
 * 网络离线监听为全局性关注点，收敛在此处（online/offline 系统级事件）。
 *
 * 双主题接线（02-ux-i18n-spec.md §2.5）：
 * - useResolvedMode：settingsStore.themeMode → 'light'|'dark'（'system' 跟随 matchMedia，本期 UI 不产生该值）；
 * - ThemeProvider 按 mode useMemo 重建 theme（createVsTheme），首帧前 persist 同步 hydrate，无白闪；
 * - useEffect 写 documentElement.dataset.vsTheme → --vs-* CSS 变量整组切换；
 * - 语言副作用：document.documentElement.lang 随 locale 同步（读屏发音/浏览器翻译提示正确）。
 * i18n 无 Provider：zustand 驱动，组件经 useTranslation 订阅。
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CssBaseline, Stack, ThemeProvider } from '@mui/material';
import AppBar from './Layout/AppBar';
import Sidebar from './Layout/Sidebar';
import Router from './router';
import { createVsTheme, applyCssVariables } from './theme';
import ToastHost from '@shared/components/ToastHost';
import ConfirmDialog from '@shared/components/ConfirmDialog';
import { useUiStore } from '@shared/stores/uiStore';
import { useSettingsStore } from '@shared/stores/settingsStore';
import { MESSAGES } from '@shared/constants/messages';
import { bootstrapStorage } from '@persistence';
import { useProjectStore } from '../features/projects/useProjectStore';
import StorageStatusBanner from '../features/storage/StorageStatusBanner';

/** 解析实际模式：'system' 跟随 matchMedia（本期 UI 不产生该值，类型兼容保留）。 */
function useResolvedMode(): 'light' | 'dark' {
  const themeMode = useSettingsStore((s) => s.themeMode);
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode;
}

/** 主题容器：全局唯一 ThemeProvider + CssBaseline（Tailwind 基线由 index.css 承担）。 */
function ThemeManager({ children }: { children: ReactNode }): JSX.Element {
  const mode = useResolvedMode();
  // 模式不变不重建（useMemo）；切换时 palette 换源，CSS 变量由下方 effect 整组切换
  const theme = useMemo(() => createVsTheme(mode), [mode]);
  useEffect(() => {
    // 驱动 --vs-* 变量切换 + color-scheme（原生滚动条/表单控件跟随）
    document.documentElement.dataset.vsTheme = mode;
    applyCssVariables(mode);
  }, [mode]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {children}
    </ThemeProvider>
  );
}

/** 语言副作用钩子：<html lang> 随 locale 同步。 */
function useDocumentLang(): void {
  const locale = useSettingsStore((s) => s.locale);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
}

/** 离线监听钩子：离线时 toast 一次；恢复在线时提示已重连。 */
function useOfflineWatcher(): void {
  const toast = useUiStore((s) => s.toast);

  const handleOffline = useCallback(() => {
    toast(MESSAGES.NETWORK_OFFLINE, 'warning');
  }, [toast]);
  const handleOnline = useCallback(() => {
    toast(MESSAGES.NETWORK_ONLINE, 'success');
  }, [toast]);

  useEffect(() => {
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [handleOffline, handleOnline]);
}

/** 外壳骨架：顶栏 + 侧栏 + 路由内容 + 全局浮层（纵向布局撑满视口）。 */
function AppShell(): JSX.Element {
  /**
   * 存储统一化一次性启动（bootstrap 自身幂等）：同步注册端口以消除与
   * useProjectStore.init() 的 getQueryPorts() 竞态，随后异步探测/后台迁移。
   * 放在其余 hook 之前，确保首次读取存储时端口已就绪。
   */
  useEffect(() => {
    void bootstrapStorage();
  }, []);

  useOfflineWatcher();
  useDocumentLang();

  /**
   * 项目 store 初始化（契约 stores.ts：App 挂载调用一次）。
   * 载项目列表 + 按 settingsStore.lastProjectId 恢复上次项目（连带 image/annotate/pipeline 三 store 联动）。
   * 放在 App 层而非 ProjectsPage：用户可能直接落在 #/pipeline 或 #/images 路由，
   * 若只在项目页初始化，这些页面将永远拿不到项目列表（画布停在「未选择项目」空态）。
   */
  const initProjects = useProjectStore((s) => s.init);
  useEffect(() => {
    void initProjects();
  }, [initProjects]);

  return (
    <Stack sx={{ height: '100vh', overflow: 'hidden' }}>
      <StorageStatusBanner />
      <AppBar />
      {/*
       * 顶栏独占一行；其下的工作区让侧栏与主内容并排，共享剩余高度。
       * 此前 Sidebar/Router 同为根 Stack 的纵向 sibling，main 被挤到视口外且高度归零。
       */}
      <Stack direction="row" sx={{ flex: 1, minHeight: 0 }}>
        <Sidebar />
        <Router />
      </Stack>
      <ToastHost />
      <ConfirmDialog />
    </Stack>
  );
}

/** 应用根组件（main.tsx 挂载）。 */
export default function App(): JSX.Element {
  return (
    <ThemeManager>
      <AppShell />
    </ThemeManager>
  );
}
