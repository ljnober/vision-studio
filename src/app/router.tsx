/**
 * router.tsx —— HashRouter 路由表（T02）。
 * 冻结路由：/projects /images /pipeline /annotate（T09–T12 替换占位组件）+ /* 重定向。
 * 页面组件经 React.lazy 懒加载，缩小首屏 chunk。
 */
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Box, CircularProgress } from '@mui/material';
import { APP_BAR_HEIGHT } from './Layout/AppBar';
import { SIDEBAR_WIDTH } from './Layout/Sidebar';

/* —— 四页懒加载占位（T09–T12 用真实页面组件同名替换） —— */
const ProjectsPage = lazy(async () => import('./pages/ProjectsPage'));
const ImagesPage = lazy(async () => import('./pages/ImagesPage'));
const PipelinePage = lazy(async () => import('./pages/PipelinePage'));
const AnnotatePage = lazy(async () => import('./pages/AnnotatePage'));

/** 懒加载期间的内容区 spinner（不闪白屏）。 */
function RouteFallback(): JSX.Element {
  return (
    <Box
      sx={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        p: 4,
      }}
    >
      <CircularProgress size={32} />
    </Box>
  );
}

/** 路由表：与 Sidebar NAV_ITEMS 一一对应。 */
export default function Router(): JSX.Element {
  return (
    <Box
      component="main"
      sx={{
        flex: 1,
        minWidth: 0,
        // 内容区从侧栏右侧开始、顶栏下方开始
        ml: SIDEBAR_WIDTH,
        pt: `${APP_BAR_HEIGHT}px`,
        height: '100%',
        boxSizing: 'border-box',
        overflow: 'hidden',
      }}
    >
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/images" element={<ImagesPage />} />
          <Route path="/pipeline" element={<PipelinePage />} />
          <Route path="/annotate" element={<AnnotatePage />} />
          {/* 根路径与未知路径统一重定向到项目页（GH Pages HashRouter 刷新不 404） */}
          <Route path="/" element={<Navigate to="/projects" replace />} />
          <Route path="*" element={<Navigate to="/projects" replace />} />
        </Routes>
      </Suspense>
    </Box>
  );
}
