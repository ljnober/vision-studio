/**
 * App.tsx —— 应用外壳（T02）。
 * 结构：ThemeManager 包裹 AppShell；AppShell = AppBar + Sidebar + Router + 全局浮层。
 * 网络离线监听为全局性关注点，收敛在此处（online/offline 系统级事件）。
 */
import { useCallback, useEffect, type ReactNode } from 'react';
import { CssBaseline, Stack, ThemeProvider } from '@mui/material';
import AppBar from './Layout/AppBar';
import Sidebar from './Layout/Sidebar';
import Router from './router';
import { theme } from './theme';
import ToastHost from '@shared/components/ToastHost';
import ConfirmDialog from '@shared/components/ConfirmDialog';
import { useUiStore } from '@shared/stores/uiStore';
import { MESSAGES } from '@shared/constants/messages';
import { useProjectStore } from '../features/projects/useProjectStore';

/** 主题容器：全局唯一 ThemeProvider + CssBaseline（Tailwind 基线由 index.css 承担）。 */
function ThemeManager({ children }: { children: ReactNode }): JSX.Element {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {children}
    </ThemeProvider>
  );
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
  useOfflineWatcher();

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
