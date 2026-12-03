/**
 * 图像源 feature 出口（T10）。
 * 页面组件从这里转发给路由占位（src/app/pages/ImagesPage.tsx）；
 * store 与工具按需具名导出，供标注页等下游 feature 复用。
 */
export { default } from './ImagesPage';
export { default as ImagesPage } from './ImagesPage';
export { default as UploadZone } from './UploadZone';
export { default as ThumbGrid } from './ThumbGrid';
export { default as Lightbox } from './Lightbox';
export { useImageStore } from './useImageStore';
export { useSourceStore } from './useSourceStore';
export { pickImages, isFsAccessAvailable } from './fsAccess';
export type { ImagePickResult, ImagePickVia } from './fsAccess';
