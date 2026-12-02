import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import './index.css';

/**
 * VisionStudio SPA 入口（T01 最小挂载占位，T02 将替换为
 * MUI ThemeProvider + App 外壳 + 路由表懒加载）。
 * HashRouter 已按架构冻结提前接好：GH Pages 子路径刷新不 404（SYS-01）。
 */
const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('未找到 #root 挂载点');
}

const placeholder = (
  <HashRouter>
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily:
          '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
      }}
    >
      <div style={{ textAlign: 'center' }}>
        <h1 style={{ fontSize: 24, marginBottom: 8 }}>VisionStudio 视觉工作台</h1>
        <p style={{ color: '#616161' }}>工程基建已就绪（T01），页面模块建设中（T02 起）。</p>
      </div>
    </div>
  </HashRouter>
);

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>{placeholder}</React.StrictMode>,
);
