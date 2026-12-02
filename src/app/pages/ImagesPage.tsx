/**
 * ImagesPage —— 图像源页占位（T02，T10 替换为真实实现）。
 */
import { Box, Paper, Typography } from '@mui/material';
import EmptyState from '@shared/components/EmptyState';
import PhotoLibraryOutlined from '@mui/icons-material/PhotoLibraryOutlined';

/** 占位页说明文案。 */
const PLACEHOLDER_HINT = '该页面为占位骨架，图像导入与管理功能将在后续任务中上线。';

export default function ImagesPage(): JSX.Element {
  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
      <Paper variant="outlined" sx={{ borderRadius: 2 }}>
        <EmptyState
          icon={PhotoLibraryOutlined}
          title="图像源"
          description={PLACEHOLDER_HINT}
        />
      </Paper>
      <Typography variant="caption" color="text.disabled" sx={{ mt: 2, display: 'block' }}>
        规划能力：批量导入 / 网格浏览 / 删除图像。
      </Typography>
    </Box>
  );
}
