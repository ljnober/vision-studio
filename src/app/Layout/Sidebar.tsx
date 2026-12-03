/**
 * Sidebar —— 左侧导航（T02，v1.2 双主题 + i18n）。
 * 四个冻结路由的导航（projects/images/pipeline/annotate），label 走字典 sidebar.nav.*；
 * 选中态按 01 §5.2 tint 方案（--vs-bg-selected 底 + primary 文字），不再用实底主色；
 * 底部展示版本号占位。
 */
import { ListItemButton, ListItemIcon, ListItemText, Stack, Typography } from '@mui/material';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import PhotoLibraryOutlined from '@mui/icons-material/PhotoLibraryOutlined';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import { NavLink } from 'react-router-dom';
import { useTranslation } from '@shared/i18n';
import type { MessageKey } from '@shared/i18n';

/** 侧栏宽度（px）。 */
export const SIDEBAR_WIDTH = 208;

/** 单条导航定义（路由路径冻结，与 router.tsx 一致；label 为字典 key）。 */
interface NavItem {
  to: string;
  labelKey: MessageKey;
  icon: typeof FolderOutlined;
}

/** 四页导航配置（顺序即 PRD 信息架构顺序）。 */
const NAV_ITEMS: readonly NavItem[] = [
  { to: '/projects', labelKey: 'sidebar.nav.projects', icon: FolderOutlined },
  { to: '/images', labelKey: 'sidebar.nav.images', icon: PhotoLibraryOutlined },
  { to: '/pipeline', labelKey: 'sidebar.nav.pipeline', icon: AccountTreeOutlined },
  { to: '/annotate', labelKey: 'sidebar.nav.annotate', icon: EditOutlined },
];

/** 版本号占位（与 package.json version 对齐，P1 可改为构建注入）。 */
const APP_VERSION = 'v0.1.0';

export default function Sidebar(): JSX.Element {
  const { t } = useTranslation();

  return (
    <Stack
      component="nav"
      sx={{
        width: SIDEBAR_WIDTH,
        flexShrink: 0,
        bgcolor: 'background.paper',
        borderRight: 1,
        borderColor: 'divider',
        // 作为 row Stack 的子项，直接铺满工作区剩余高度
        height: '100%',
        pt: 1,
      }}
    >
      <Stack component="ul" sx={{ listStyle: 'none', m: 0, p: 0, gap: 0.5 }}>
        {NAV_ITEMS.map(({ to, labelKey, icon: Icon }) => (
          <li key={to}>
            <ListItemButton
              component={NavLink}
              to={to}
              sx={{
                mx: 1,
                borderRadius: 1.5, // lg(12px)：Sidebar 导航项（01 §4.1）
                minHeight: 40,
                px: 1.5,
                // 键盘焦点环（01 §5.2）
                '&.Mui-focusVisible': { boxShadow: 'var(--vs-focus-ring)' },
                /* 选中态：tint 方案（01 §5.2）——底 --vs-bg-selected、文字/图标 primary、
                   左侧 3px 指示条；不再用 primary.main 实底。 */
                '&.active': {
                  bgcolor: 'var(--vs-bg-selected)',
                  color: 'primary.main',
                  position: 'relative',
                  '&::before': {
                    content: '""',
                    position: 'absolute',
                    left: 0,
                    top: 8,
                    bottom: 8,
                    width: 3,
                    borderRadius: 2,
                    bgcolor: 'primary.main',
                  },
                  '& .MuiListItemIcon-root': { color: 'inherit' },
                  '&:hover': { bgcolor: 'var(--vs-bg-selected-strong)' },
                },
                /* 未选中 hover：--vs-bg-hover（01 §5.2） */
                '&:hover:not(.active)': { bgcolor: 'var(--vs-bg-hover)' },
              }}
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <Icon sx={{ fontSize: 20 }} />
              </ListItemIcon>
              <ListItemText primary={t(labelKey)} primaryTypographyProps={{ variant: 'body1' }} />
            </ListItemButton>
          </li>
        ))}
      </Stack>
      <Typography
        variant="caption"
        color="text.disabled"
        sx={{ mt: 'auto', px: 2, py: 1.5 }}
      >
        {APP_VERSION}
      </Typography>
    </Stack>
  );
}
