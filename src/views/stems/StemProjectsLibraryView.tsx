import React, { useState } from 'react';
import { Check, Layers, Trash2, Edit3, HardDrive } from '../../components/ui/icons';
import type { StemProject } from '../../types/analysis';
import { formatBytes } from '../../utils/fileSizeFormat';
import { getTranslations, type Language } from '../../i18n';
import { useStemProjects } from '../../hooks/useStemProjects';
import { fmt } from '../../utils/fmt';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardOpenButton,
  ConfirmButton,
  EmptyState,
  IconButton,
  PageHeader,
  Spinner,
  TextField,
  ViewPage,
} from '../../components/ui';
import { StemProjectsCardSkeleton } from '../../components/layout/skeletons/MediaViewsSkeleton';

interface StemProjectsLibraryViewProps {
  onOpenProject: (projectId: number) => void;
  onOpenCreateProject?: () => void;
  currentLang: Language;
}

export const StemProjectsLibraryView: React.FC<StemProjectsLibraryViewProps> = ({
  onOpenProject,
  onOpenCreateProject,
  currentLang,
}) => {
  const t = getTranslations(currentLang);
  const { projects, loading, error, deleteProject, renameProject } = useStemProjects(t);
  const [editingProjectId, setEditingProjectId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const handleStartRename = (project: StemProject) => {
    setEditingProjectId(project.id);
    setEditingTitle(project.title);
  };

  const handleSaveRename = async (projectId: number) => {
    const title = editingTitle.trim();
    if (!title) return;
    if (await renameProject(projectId, title)) setEditingProjectId(null);
  };

  const statusBadge = (project: StemProject) => {
    switch (project.status) {
      case 'ready':
        return null;
      case 'separating':
        return (
          <Badge tone="cyan" className="tabular-nums">
            <Spinner size="sm" tone="current" />
            {fmt(t.stems.statusSeparating, Math.round(project.progress * 100))}
          </Badge>
        );
      case 'failed':
        return <Badge tone="red">{t.stems.statusFailed}</Badge>;
      default:
        return <Badge>{t.stems.statusQueued}</Badge>;
    }
  };

  return (
    <ViewPage className="w-full">
      {/* Library section header */}
      <Card variant="panel" padding="md">
        <PageHeader
          icon={<Layers />}
          title={t.stems.title}
          description={t.stems.subtitle}
          actions={
            onOpenCreateProject && (
              <Button variant="primary" onClick={onOpenCreateProject}>
                <Layers />
                {t.stems.newProject}
              </Button>
            )
          }
        />
      </Card>

      {error && <Callout tone="danger">{error}</Callout>}

      {loading && projects.length === 0 ? (
        <StemProjectsCardSkeleton label={t.stems.loadingProjects} />
      ) : projects.length === 0 ? (
        <Card variant="panel" padding="md">
          <EmptyState icon={<Layers />} title={t.stems.noProjects} description={t.stems.noProjectsDesc} />
        </Card>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(66),1fr))] gap-4">
          {projects.map((project) => (
            <Card key={project.id} padding="sm" interactive className="relative flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  {editingProjectId === project.id ? (
                    <div className="relative z-2 flex gap-1.5">
                      <TextField
                        size="sm"
                        aria-label={t.stems.renameProject}
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleSaveRename(project.id);
                          if (e.key === 'Escape') {
                            // Only the edit ends, not the dialog around the list.
                            e.preventDefault();
                            e.stopPropagation();
                            setEditingProjectId(null);
                          }
                        }}
                        className="flex-1"
                        autoFocus
                      />
                      <IconButton size="sm" label={t.stems.saveName} onClick={() => void handleSaveRename(project.id)}>
                        <Check />
                      </IconButton>
                    </div>
                  ) : (
                    <h3 className="truncate text-md font-bold text-fg">{project.title}</h3>
                  )}

                  <p className="mt-0.5 truncate text-ui text-fg-secondary">
                    {project.artist} · {project.album}
                  </p>
                </div>

                {statusBadge(project)}
              </div>

              <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-2">
                <div className="flex items-center gap-3.5 text-xs text-fg-muted tabular-nums">
                  <span className="flex items-center gap-1">
                    <Layers size={13} /> {fmt(t.stems.tracksCount, project.channels.length)}
                  </span>
                  <span className="flex items-center gap-1">
                    <HardDrive size={13} /> {formatBytes(project.disk_size_bytes)}
                  </span>
                </div>
                {/* Lifted while the question is open, or the buttons of the next cards would cover it. */}
                <div className="relative z-2 flex gap-1 has-aria-expanded:z-50">
                  <IconButton size="sm" label={t.stems.renameProject} onClick={() => handleStartRename(project)}>
                    <Edit3 />
                  </IconButton>
                  <ConfirmButton
                    iconLabel={t.stems.deleteProject}
                    question={fmt(t.stems.deleteConfirm, project.title)}
                    confirmLabel={t.stems.deleteProject}
                    cancelLabel={t.common.cancel}
                    onConfirm={() => deleteProject(project.id)}
                    className="hover:text-accent-red"
                  >
                    <Trash2 />
                  </ConfirmButton>
                </div>
              </div>

              <CardOpenButton label={`${t.stems.openStudio}: ${project.title}`} onClick={() => onOpenProject(project.id)} />
            </Card>
          ))}
        </div>
      )}
    </ViewPage>
  );
};
