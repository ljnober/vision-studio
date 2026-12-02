import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import './index.css';
import App from './app/App';

/**
 * VisionStudio SPA 入口（T02 接线完成版）：
 * HashRouter（GH Pages 子路径刷新不 404，SYS-01）→ ThemeProvider（App 内）→ App 外壳。
 * ORT / OpenCV 均为首屏不加载的懒初始化资源，由引擎层按需加载。
 */
const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('未找到 #root 挂载点');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>,
);
