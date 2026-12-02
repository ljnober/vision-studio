/**
 * EmptyState —— 通用空态占位组件（T02）。
 * 用于「无项目/无图像/无标注」等空列表场景：图标 + 主标题 + 可选说明 + 可选操作按钮。
 */
import type { ReactNode } from 'react';
import { Box, Button, Typography } from '@mui/material';
import type { SvgIconComponent } from '@mui/icons-material';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';

export interface EmptyStateProps {
  /** 主提示（如「暂无项目」） */
  title: string;
  /** 次级说明文字，可缺省 */
  description?: string;
  /** 操作按钮文案；缺省不渲染按钮 */
  actionLabel?: string;
  /** 点击操作按钮回调 */
  onAction?: () => void;
  /** 自定义图标（MUI 图标组件），缺省用文件夹图标 */
  icon?: SvgIconComponent;
  /** 图标下方的自定义内容插槽（如导入入口） */
  children?: ReactNode;
}

/** 图标与标题间距（px）。 */
const ICON_SIZE = 56;

/** EmptyState：受控组件，无内部状态。 */
export default function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  icon: Icon = FolderOpenOutlined,
  children,
}: EmptyStateProps): JSX.Element {
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
        py: 8,
        px: 2,
        textAlign: 'center',
      }}
    >
      <Icon sx={{ fontSize: ICON_SIZE, color: 'text.disabled' }} />
      <Typography variant="h4" color="text.secondary">
        {title}
      </Typography>
      {description !== undefined && description.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 360 }}>
          {description}
        </Typography>
      )}
      {actionLabel !== undefined && onAction !== undefined && (
        <Button variant="contained" onClick={onAction} sx={{ mt: 1 }}>
          {actionLabel}
        </Button>
      )}
      {children}
    </Box>
  );
}
