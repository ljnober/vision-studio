# public/vendor/ —— 大体积第三方运行时（冻结决策 D8）

本目录存放**不参与 npm 依赖树的大体积运行时资源**，构建时原样拷入 `dist/vendor/`。
二进制文件**不入 git**（见仓库根 `.gitignore`），但本 README 保留目录占位。

## opencv.js

- 官方**单文件构建**（wasm 内嵌），约 **8–10MB**。
- 后续放入本目录：`public/vendor/opencv.js`（懒加载，worker 内 fetch + Blob URL 注入）。
- 来源建议：OpenCV 官方发布页 4.x `opencv.js`（js/wasm 合一版本）。
- 若使用 js+wasm 分离版，T04 需设置 `Module.locateFile`（接口不变）。

## ort/

- 由 `scripts/copy-ort-wasm.mjs` 在 `npm run build`（及 `npm run copy-ort-wasm`）时自动维护。
- 内容：`onnxruntime-web/dist` 下的 `*.wasm`、`*.mjs`（含 `ort-wasm-simd-threaded.jsep.wasm` 等 WebGPU EP 所需文件）。
- 运行时经 `ort.env.wasm.wasmPaths = ${BASE_URL}vendor/ort/` 加载（见 T05 `ortLoader.ts`）。

## 版本纪律（冻结）

- 升级 opencv.js / onnxruntime-web 版本须经架构师确认（接口契约 2.4/2.5 依赖其类型与行为）。
- 首次构建前请执行：`npm run build`（自动复制 ort wasm）；opencv.js 手动放置即可开发
  （T04 加载器失败时会抛 `AppError{code:'OPENCV_LOAD_FAILED'}`，可走 CDN 验证）。
