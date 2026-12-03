/**
 * ProjectsPage —— 项目管理页（T12，替换 T02 占位；v1.2 i18n）。
 * 网格展示 ProjectCard；「新建项目」打开 NewProjectDialog；无项目空态引导创建。
 * 注：项目 store 的 init（载列表 + 恢复上次项目）由 App 层挂载时统一调用（T13 接线），
 * 本页不再重复触发，避免两处初始化竞态。
 */
import { useState } from 'react';
import { Box, Button, Grid, Paper, Typography } from '@mui/material';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import AddOutlined from '@mui/icons-material/AddOutlined';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@shared/i18n';
import { useProjectStore } from './useProjectStore';
import ProjectCard from './ProjectCard';
import NewProjectDialog from './NewProjectDialog';

export default function ProjectsPage(): JSX.Element {
  const { projects, currentId, status } = useProjectStore(
    useShallow((s) => ({ projects: s.projects, currentId: s.currentId, status: s.status })),
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const { t } = useTranslation();

  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 1280, mx: 'auto' }}>
        {/* 顶部操作条 */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Typography variant="h3">{t('projects.pageTitle')}</Typography>
          <Button
            variant="contained"
            startIcon={<AddOutlined />}
            onClick={() => setDialogOpen(true)}
            sx={{ ml: 'auto' }}
          >
            {t('projects.create')}
          </Button>
        </Box>

        {/* 列表/空态 */}
        {status === 'ready' && projects.length === 0 ? (
          <Paper variant="outlined" sx={{ borderRadius: 2 }}>
            <Box sx={{ py: 4 }}>
              <EmptyProjects onCreate={() => setDialogOpen(true)} />
            </Box>
          </Paper>
        ) : (
          <Grid container spacing={2}>
            {projects.map((p) => (
              <Grid item key={p.id} xs={12} sm={6} md={4}>
                <ProjectCard project={p} current={p.id === currentId} />
              </Grid>
            ))}
          </Grid>
        )}
      </Box>

      <NewProjectDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </Box>
  );
}

/** 空态引导（图标 + 文案 + 创建按钮）。 */
function EmptyProjects({ onCreate }: { onCreate: () => void }): JSX.Element {
  const { t } = useTranslation();
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, px: 2 }}>
      <FolderOpenOutlined sx={{ fontSize: 56, color: 'text.disabled' }} />
      <Typography variant="h4" color="text.secondary">
        {t('projects.empty')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 360, textAlign: 'center' }}>
        {t('projects.emptyHint')}
      </Typography>
      <Button variant="contained" startIcon={<AddOutlined />} onClick={onCreate} sx={{ mt: 1 }}>
        {t('projects.create')}
      </Button>
    </Box>
  );
}
