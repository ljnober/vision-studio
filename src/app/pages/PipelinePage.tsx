/**
 * PipelinePage —— 工具流画布页占位（T02，T11 替换为真实实现）。
 */
import { Box, Paper, Typography } from '@mui/material';
import EmptyState from '@shared/components/EmptyState';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';

/** 占位页说明文案。 */
const PLACEHOLDER_HINT = '该页面为占位骨架，节点式工具流画布将在后续任务中上线。';

export default function PipelinePage(): JSX.Element {
  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
      <Paper variant="outlined" sx={{ borderRadius: 2 }}>
        <EmptyState
          icon={AccountTreeOutlined}
          title="工具流画布"
          description={PLACEHOLDER_HINT}
        />
      </Paper>
      <Typography variant="caption" color="text.disabled" sx={{ mt: 2, display: 'block' }}>
        规划能力：节点编排 / 参数配置 / 运行与预览。
      </Typography>
    </Box>
  );
}
