/* ESLint 配置（T01 冻结项之一）：TypeScript strict + React hooks + React Refresh。 */
module.exports = {
  root: true,
  env: { browser: true, es2021: true, worker: true, node: true },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
  ],
  ignorePatterns: ['dist', 'public/vendor', 'coverage', '*.cjs', '*.mjs'],
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint', 'react-hooks', 'react-refresh'],
  rules: {
    /* 与 tsconfig noUnused* 呼应，但在 lint 侧给出可自动修复的告警 */
    '@typescript-eslint/no-unused-vars': [
      'warn',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
    ],
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/explicit-function-return-type': 'off',
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
    'react-refresh/only-export-components': 'off',
    'no-console': ['warn', { allow: ['warn', 'error'] }],
  },
};
