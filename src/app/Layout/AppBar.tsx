/**
 * AppBar —— 顶部栏（T02 骨架，T12 接入 ProjectPicker，v1.2 双主题 + i18n）。
 * 左侧应用名 + OpenCV/推理后端状态徽标（tint 风格，01 §5.1）；
 * 右区顺序（02 §3.4 三段式「信息 → 上下文 → 偏好」）：
 * cv Chip → ort Chip → ProjectPicker → 竖分隔线 → ThemeToggle → LanguageMenu。
 * 高度冻结 56px（与 Sidebar 常量一致）。
 */
import { Chip, Stack, Toolbar, Typography } from '@mui/material';
import MemoryOutlined from '@mui/icons-material/MemoryOutlined';
import { useUiStore } from '@shared/stores/uiStore';
import { useTranslation } from '@shared/i18n';
import ProjectPicker from '../../features/projects/ProjectPicker';
import ThemeToggle from './ThemeToggle';
import LanguageMenu from './LanguageMenu';

/** 顶栏高度（px）。 */
export const APP_BAR_HEIGHT = 56;

/**
 * cvStatus → 徽标文案/颜色映射（tint 风格由下方 Chip sx 统一着色；
 * color 语义位仅决定圆点/tint 用的语义 token）。
 */
function cvChipProps(
  status: 'idle' | 'loading' | 'ready' | 'error',
  t: (k: 'engine.cvLoading' | 'engine.cvReady' | 'engine.cvFailed' | 'engine.cvIdle') => string,
): { label: string; tone: 'info' | 'success' | 'error' | 'default' } {
  switch (status) {
    case 'loading':
      return { label: t('engine.cvLoading'), tone: 'info' };
    case 'ready':
      return { label: t('engine.cvReady'), tone: 'success' };
    case 'error':
      return { label: t('engine.cvFailed'), tone: 'error' };
    case 'idle':
      return { label: t('engine.cvIdle'), tone: 'default' };
  }
}

/** ortBackend → 徽标文案/颜色映射（无状态不渲染）。 */
function ortChipProps(
  backend: 'webgpu' | 'wasm' | 'uninitialized',
  t: (k: 'engine.ortWebgpu' | 'engine.ortWasm') => string,
): { label: string; tone: 'success' | 'warning' } | null {
  switch (backend) {
    case 'webgpu':
      return { label: t('engine.ortWebgpu'), tone: 'success' };
    case 'wasm':
      return { label: t('engine.ortWasm'), tone: 'warning' };
    case 'uninitialized':
      return null;
  }
}

/** 语义 tone → token 名映射（tint 底 / 提亮文字，01 §5.1 状态 Chip 规范）。 */
const TONE_TOKEN: Record<string, { dot: string; text: string; bg: string }> = {
  success: { dot: 'var(--vs-success)', text: 'var(--vs-success-strong)', bg: 'var(--vs-success-tint)' },
  info: { dot: 'var(--vs-info)', text: 'var(--vs-info-strong)', bg: 'var(--vs-info-tint)' },
  warning: { dot: 'var(--vs-warning)', text: 'var(--vs-warning-strong)', bg: 'var(--vs-warning-tint)' },
  error: { dot: 'var(--vs-error)', text: 'var(--vs-error-strong)', bg: 'var(--vs-error-tint)' },
  default: { dot: 'var(--vs-text-disabled)', text: 'var(--vs-text-secondary)', bg: 'transparent' },
};

/** 状态徽标 Chip（tint 风格：6px 圆点 + 12px tint 文字 + tint 底、无边框）。 */
function StatusChip({ label, tone }: { label: string; tone: string }): JSX.Element {
  const token = TONE_TOKEN[tone] ?? TONE_TOKEN.default;
  return (
    <Chip
      size="small"
      label={label}
      sx={{
        height: 24,
        borderRadius: 999,
        bgcolor: token.bg,
        color: token.text,
        fontSize: 12,
        border: 'none',
        '& .MuiChip-label': { px: 1, display: 'flex', alignItems: 'center', gap: 0.5 },
        '&::before': {
          content: '""',
          width: 6,
          height: 6,
          borderRadius: '50%',
          bgcolor: token.dot,
          flexShrink: 0,
        },
      }}
    />
  );
}

export default function AppBar(): JSX.Element {
  const cvStatus = useUiStore((s) => s.cvStatus);
  const ortBackend = useUiStore((s) => s.ortBackend);
  const { t } = useTranslation();
  const cv = cvChipProps(cvStatus, t);
  const ort = ortChipProps(ortBackend, t);

  return (
    <Toolbar
      sx={{
        minHeight: { xs: APP_BAR_HEIGHT, md: APP_BAR_HEIGHT },
        height: APP_BAR_HEIGHT,
        bgcolor: 'background.paper',
        borderBottom: 1,
        borderColor: 'divider',
        gap: 2,
      }}
    >
      <MemoryOutlined color="primary" />
      <Typography variant="h4" noWrap component="div">
        {t('common.appName')}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ ml: 'auto', alignItems: 'center' }}>
        {/* 状态信息区（sm–md 降级隐藏：信息可由运行 toast 获知，02 §3.4） */}
        <Stack
          direction="row"
          spacing={1}
          sx={{ alignItems: 'center', display: { xs: 'flex', sm: 'none', md: 'flex' } }}
        >
          <StatusChip label={cv.label} tone={cv.tone} />
          {ort !== null && <StatusChip label={ort.label} tone={ort.tone} />}
        </Stack>
        {/* 项目选择器（T12 接线：切换即三 store 联动） */}
        <ProjectPicker />
        {/* 偏好区：与上下文区之间 1px 竖分隔线（高 20，左右 8px 间距，02 §3.4） */}
        <Stack
          direction="row"
          spacing={1}
          sx={{ alignItems: 'center' }}
          divider={
            <Stack
              sx={{ width: 1, height: 20, bgcolor: 'var(--vs-divider)', mx: 0 }}
              component="span"
            />
          }
        >
          <ThemeToggle />
          <LanguageMenu />
        </Stack>
      </Stack>
    </Toolbar>
  );
}
