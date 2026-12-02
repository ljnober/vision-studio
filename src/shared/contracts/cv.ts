/**
 * CV 引擎适配层契约（★ 冻结，ARCHITECTURE.md 2.4 节）。
 * OpenCV.js 加载器与 Mat 工具实现位于 src/engine/cv/*（T04）；
 * 本文件只承载签名，不含实现。
 */
import type { CvMat, CvModule } from '@engine/cv/cvTypes';
import type { AppError } from '../types';

/** OpenCV 加载状态（uiStore.cvStatus 的数据源）。 */
export interface CvLoadState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  progress: number;
  error?: AppError;
}

/**
 * 幂等加载 OpenCV.js（worker 内调用）。
 * 实现：fetch(`${BASE_URL}vendor/opencv.js`) 流式读取 → 下载进度(0~0.9) →
 * Blob URL 注入 <script> → onRuntimeInitialized → progress=1 → resolve(window.cv)。
 * loading 中重复调用复用同一 Promise；ready 直接返回；
 * 失败抛 AppError{code:'OPENCV_LOAD_FAILED'} 并置 error 态。
 */
export declare function loadOpenCV(onProgress?: (p: number) => void): Promise<CvModule>;

/** 取当前 cv 模块；未就绪返回 null。 */
export declare function getCv(): CvModule | null;

/** 订阅加载状态变化；返回退订函数。 */
export declare function subscribeCvState(fn: (s: CvLoadState) => void): () => void;

/** 失败后重试入口：清空缓存状态重新加载。 */
export declare function retryLoad(): Promise<CvModule>;

/* ---------- matUtils.ts ---------- */

/** ImageBitmap/HTMLImageElement → BGR cv.Mat（新分配）。 */
export declare function matFromImage(cv: CvModule, img: ImageBitmap | HTMLImageElement): CvMat;

/** Mat → 预览 dataURL（最长边 ≤ maxWidth 的 JPEG）。引擎生成节点预览的唯一途径。 */
export declare function matToDataUrl(
  cv: CvModule,
  mat: CvMat,
  maxWidth?: number,
  quality?: number,
): Promise<string>;

/** 深拷贝 Mat。 */
export declare function cloneMat(cv: CvModule, src: CvMat): CvMat;

/** 安全批量释放（容错重复 delete）。 */
export declare function releaseAll(mats: readonly (CvMat | unknown)[]): void;

/** Mat 尺寸/通道信息。 */
export declare function matInfo(mat: CvMat): { width: number; height: number; channels: number };
