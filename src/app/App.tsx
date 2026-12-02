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
    toast('网络连接已断开，部分功能不可用', 'warning');
  }, [toast]);
  const handleOnline = useCallback(() => {
    toast('网络连接已恢复', 'success');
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

  return (
    <Stack sx={{ height: '100vh', overflow: 'hidden' }}>
      <AppBar />
      <Sidebar />
      <Router />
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
