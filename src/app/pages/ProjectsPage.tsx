/**
 * ProjectsPage —— 项目管理页占位（T02，T09 替换为真实实现）。
 */
import { Box, Paper, Typography } from '@mui/material';
import EmptyState from '@shared/components/EmptyState';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';

/** 占位页说明文案。 */
const PLACEHOLDER_HINT = '该页面为占位骨架，项目管理功能将在后续任务中上线。';

export default function ProjectsPage(): JSX.Element {
  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
      <Paper variant="outlined" sx={{ borderRadius: 2 }}>
        <EmptyState
          icon={FolderOpenOutlined}
          title="项目管理"
          description={PLACEHOLDER_HINT}
        />
      </Paper>
      <Typography variant="caption" color="text.disabled" sx={{ mt: 2, display: 'block' }}>
        规划能力：创建 / 重命名 / 删除项目，项目统计概览。
      </Typography>
    </Box>
  );
}
