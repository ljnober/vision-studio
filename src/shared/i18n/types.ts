/**
 * i18n 纯类型定义（02-ux-i18n-spec.md §2.2）。
 * 零运行时依赖；对 zh-CN 字典的引用为编译期类型推导（isolatedModules 下经 import type 擦除）。
 */

/** 界面语言。 */
export type Locale = 'zh-CN' | 'en-US';

/** 主题模式。'system' 为类型层保留（theme 层已支持三态解析），本期 UI 只暴露 light/dark 二态切换。 */
export type ThemeMode = 'light' | 'dark' | 'system';

/** 插值参数：t('x', { title: '阈值分割' })。 */
export type TranslationParams = Record<string, string | number>;

/** 把嵌套字典对象压平成 'module.key' 点路径的联合类型（编译期，递归模板类型）。 */
export type FlattenKeys<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends object
      ? `${K}.${FlattenKeys<T[K]>}`
      : never;
}[keyof T & string];

/** 全部合法文案 key（由 zh-CN 字典推导，写错 key 直接编译报错）。 */
export type MessageKey = FlattenKeys<typeof import('./locales/zh-CN').zhCN>;
