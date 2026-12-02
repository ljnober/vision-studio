/**
 * Sidebar —— 左侧导航（T02）。
 * 四个冻结路由的中文导航（projects/images/pipeline/annotate，T09–T12 逐页替换实现），
 * 当前路由高亮；底部展示版本号占位。
 */
import { ListItemButton, ListItemIcon, ListItemText, Stack, Typography } from '@mui/material';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import PhotoLibraryOutlined from '@mui/icons-material/PhotoLibraryOutlined';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import { NavLink } from 'react-router-dom';
import { APP_BAR_HEIGHT } from './AppBar';

/** 侧栏宽度（px）。 */
export const SIDEBAR_WIDTH = 208;

/** 单条导航定义（路由路径冻结，与 router.tsx 一致）。 */
interface NavItem {
  to: string;
  label: string;
  icon: typeof FolderOutlined;
}

/** 四页导航配置（顺序即 PRD 信息架构顺序）。 */
const NAV_ITEMS: readonly NavItem[] = [
  { to: '/projects', label: '项目管理', icon: FolderOutlined },
  { to: '/images', label: '图像源', icon: PhotoLibraryOutlined },
  { to: '/pipeline', label: '工具流画布', icon: AccountTreeOutlined },
  { to: '/annotate', label: '标注工作台', icon: EditOutlined },
];

/** 版本号占位（与 package.json version 对齐，P1 可改为构建注入）。 */
const APP_VERSION = 'v0.1.0';

export default function Sidebar(): JSX.Element {
  return (
    <Stack
      component="nav"
      sx={{
        width: SIDEBAR_WIDTH,
        flexShrink: 0,
        bgcolor: 'background.paper',
        borderRight: 1,
        borderColor: 'divider',
        // 顶栏下方起铺满剩余高度
        height: `calc(100% - ${APP_BAR_HEIGHT}px)`,
        pt: 1,
      }}
    >
      <Stack component="ul" sx={{ listStyle: 'none', m: 0, p: 0, gap: 0.5 }}>
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <ListItemButton
              component={NavLink}
              to={to}
              sx={{
                mx: 1,
                borderRadius: 1.5,
                '&.active': {
                  bgcolor: 'primary.main',
                  color: 'primary.contrastText',
                  '& .MuiListItemIcon-root': { color: 'inherit' },
                },
              }}
            >
              <ListItemIcon sx={{ minWidth: 40 }}>
                <Icon />
              </ListItemIcon>
              <ListItemText primary={label} primaryTypographyProps={{ variant: 'body1' }} />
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
