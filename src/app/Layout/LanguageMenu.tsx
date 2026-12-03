/**
 * LanguageMenu —— AppBar 语言切换按钮 + Menu（02-ux-i18n-spec.md §3.2）。
 * 单击弹出 Menu（两语言，当前项 selected + Check）；点击项 → setLocale → 菜单关闭 →
 * 全界面文案更新（无确认对话框：可逆操作，误切可凭原生书写项自救）。
 * 键盘：Tab → Enter/Space 打开 → ↑↓ 移动 → Enter 选中 → Esc 关回（MUI Menu 原生）。
 */
import { useState } from 'react';
import { MenuItem, Menu, Tooltip, IconButton } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import TranslateOutlined from '@mui/icons-material/TranslateOutlined';
import { LOCALES, useTranslation } from '@shared/i18n';
import { useSettingsStore } from '@shared/stores/settingsStore';

export default function LanguageMenu(): JSX.Element {
  const { t, locale } = useTranslation();
  const setLocale = useSettingsStore((s) => s.setLocale);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  // aria-label 用当前语言单语（读屏简洁）；tooltip 双语（误切语言可自救）
  const label = t('appBar.switchLanguage');
  const tooltip = locale === 'zh-CN' ? `${label} / Switch language` : `${label} / 切换语言`;

  return (
    <>
      <Tooltip title={tooltip} placement="bottom">
        <IconButton
          size="medium"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          onClick={(e) => setAnchor(e.currentTarget)}
          sx={{
            width: 36,
            height: 36,
            borderRadius: 1,
            color: 'text.secondary',
            '&:hover': { bgcolor: 'var(--vs-bg-hover)', color: 'text.primary' },
          }}
        >
          <TranslateOutlined fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        {LOCALES.map(({ code, nativeName }) => (
          <MenuItem
            key={code}
            selected={code === locale}
            onClick={() => {
              setLocale(code);
              setAnchor(null);
            }}
            dense
            sx={{ minHeight: 36, minWidth: 160, gap: 1 }}
          >
            {nativeName /* 简体中文 / English：永远原生书写，不随界面语言翻译 */}
            {code === locale && <CheckIcon fontSize="small" sx={{ ml: 'auto' }} aria-hidden />}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
