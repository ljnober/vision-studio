# VisionStudio 视觉工作台

纯浏览器端的**节点式机器视觉工具流与 AI 推理标注平台**。无后端、零上传：项目、图像、模型、标注全部保存在浏览器本地 IndexedDB，托管于 GitHub Pages 即开即用。

## 功能模块

| 模块 | 说明 |
| --- | --- |
| 项目管理 | 多项目创建 / 重命名 / 删除（级联），概要统计 |
| 图像源 | 批量导入（多选 / 整文件夹 / 拖拽）、分页网格浏览、大图预览与删除 |
| 工具流画布 | React Flow 节点式流水线：阈值 / Canny / 形态学 / 滤波 / 模板匹配 / 轮廓（OpenCV.js）+ ONNX 检测 / 分割 |
| 标注工作台 | 矩形 / 多边形标注、类别管理、顶点编辑、JSON 导出 |

<!-- 截图占位：T13 集成联调后补充实际截图 -->
<!-- ![项目管理](docs/screenshots/projects.png) -->
<!-- ![图像源](docs/screenshots/images.png) -->
<!-- ![工具流画布](docs/screenshots/pipeline.png) -->
<!-- ![标注工作台](docs/screenshots/annotate.png) -->

## 本地开发

环境要求：Node.js ≥ 20（CI 使用 22）、npm ≥ 10。

```bash
npm install
npm run dev        # http://localhost:5173/vision-studio/
```

首次 `npm run dev` / `npm run build` 会自动完成两类运行时供给：

- `public/vendor/ort/`：`npm run build` 时由 `scripts/copy-ort-wasm.mjs` 从 onnxruntime-web 复制；
- `public/vendor/opencv.js`：缺失时由 `scripts/copy-vendor-assets.mjs` 从 devDependency `@techstark/opencv-js` 复制（也可按 `public/vendor/README.md` 手工放置自定义构建，脚本不会覆盖已存在文件）。

> 两者均因体积原因不入 git（见 `.gitignore`）。

## 构建

```bash
npm run build      # copy-vendor-assets + copy-ort-wasm + tsc --noEmit + vite build
npm run preview    # 本地预览构建产物
```

## 部署（GitHub Pages）

1. 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**；
2. 推送到 `main` 分支即自动构建部署（`.github/workflows/deploy.yml`，Node 22 + 官方 Pages 四步流）；`workflow_dispatch` 可手动触发；
3. 部署完成后访问 `https://<user>.github.io/vision-studio/`。

### base path 自定义

构建默认使用 `/vision-studio/`（与仓库名一致）。若仓库名不同或使用自定义域名，在构建时覆盖环境变量：

```bash
VITE_BASE=/ npm run build          # 用户主页仓库（user.github.io）用根路径
VITE_BASE=/my-repo/ npm run build  # 项目仓库用子路径（保留前后斜杠）
```

CI 场景等价做法：在 workflow 的 build 步骤前设置 `env: VITE_BASE: /xxx/`。

## 数据与隐私

- **模型文件（.onnx，≤500MB）与图像（≤50MB/张）只存浏览器 IndexedDB，不经任何服务器、不进 git**；清除浏览器站点数据即全部抹除。
- 建议重要模型/标注使用标注工作台的 JSON 导出自行备份。

## 浏览器兼容性

| 能力 | 要求 |
| --- | --- |
| WebGPU 推理（优先） | Chrome / Edge 113+ |
| WASM 推理（自动回退） | 现代浏览器通用 |
| 文件夹整批导入 | Chromium 系（File System Access API）；其他浏览器自动降级多选 |
| 总体建议 | **Chromium 系浏览器（Chrome / Edge）最新版**；Firefox / Safari 可用但无 WebGPU 与目录导入 |

## 目录速览

```
src/
  app/          # 应用外壳：theme / router / Layout / 页面转发壳
  features/     # 业务 feature：projects / images / pipeline / annotate（store + 组件）
  domain/       # 工具块注册表与 8 类算子
  engine/       # OpenCV.js 加载器 / ORT 初始化 / 推理前后处理 / Worker
  persistence/  # IndexedDB 唯一访问入口（projects/images/thumbs/models/annotations）
  shared/       # 冻结契约与类型 / 错误工厂 / 常量文案 / 全局 store / 通用组件
.github/workflows/deploy.yml   # Pages 自动部署
scripts/        # 构建期供给脚本（ort wasm / opencv.js）与持久化冒烟
```

## 版本纪律

opencv.js / onnxruntime-web 版本升级涉及引擎接口契约（架构 2.4/2.5），须经架构师确认；workflow 内 `dist/vendor/ort` 文件数断言需同步调整。
