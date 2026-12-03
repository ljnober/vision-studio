/**
 * ThemeToggle —— AppBar 明/暗主题切换按钮（02-ux-i18n-spec.md §3.3）。
 * 图标语义 = 动作去向（浅色下显示 DarkMode，点击进入深色）；一击直达、无确认。
 * 不设持久 selected/tint 底（瞬时动作按钮，与语言按钮同规格）；hover 走 --vs-bg-hover。
 * 持久化由 settingsStore.persist 自动完成。
 */
import { Tooltip, IconButton } from '@mui/material';
import DarkModeOutlined from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlined from '@mui/icons-material/LightModeOutlined';
import { useTranslation } from '@shared/i18n';
import { useSettingsStore } from '@shared/stores/settingsStore';

export default function ThemeToggle(): JSX.Element {
  const { t } = useTranslation();
  const themeMode = useSettingsStore((s) => s.themeMode);
  const setThemeMode = useSettingsStore((s) => s.setThemeMode);
  const isDark = themeMode === 'dark'; // 'system' 按解析后模式判定（本期 UI 不产生该值）

  // aria-label 描述动作结果（读屏清晰）；tooltip 为双语可见文本（误切语言可自救）
  const label = isDark ? t('appBar.toLight') : t('appBar.toDark');
  const tooltip = isDark
    ? `${t('appBar.toLight')} / Switch to light mode`
    : `${t('appBar.toDark')} / Switch to dark mode`;

  return (
    <Tooltip title={tooltip} placement="bottom">
      <IconButton
        size="medium"
        aria-label={label}
        onClick={() => setThemeMode(isDark ? 'light' : 'dark')}
        sx={{
          width: 36,
          height: 36,
          borderRadius: 1,
          color: 'text.secondary',
          '&:hover': { bgcolor: 'var(--vs-bg-hover)', color: 'text.primary' },
        }}
      >
        {isDark ? <LightModeOutlined fontSize="small" /> : <DarkModeOutlined fontSize="small" />}
      </IconButton>
    </Tooltip>
  );
}
