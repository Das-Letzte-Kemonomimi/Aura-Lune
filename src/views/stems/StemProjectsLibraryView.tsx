import React, { useState } from 'react';
import { Layers, Play, Trash2, Edit3, HardDrive, Sparkles } from '../../components/ui/icons';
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
  ConfirmDialog,
  EmptyState,
  IconButton,
  PageHeader,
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
  const [pendingDelete, setPendingDelete] = useState<{ id: number; title: string } | null>(null);

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const { id } = pendingDelete;
    setPendingDelete(null);
    await deleteProject(id);
  };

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
        return <Badge tone="green" className="font-bold">{t.stems.statusReady}</Badge>;
      case 'separating':
        return (
          <Badge tone="cyan" className="font-bold">
            <Sparkles size={10} className="motion-safe:animate-spin" />
            {fmt(t.stems.statusSeparating, Math.round(project.progress * 100))}
          </Badge>
        );
      case 'failed':
        return <Badge tone="red" className="font-bold">{t.stems.statusFailed}</Badge>;
      default:
        return <Badge className="font-bold">{t.stems.statusQueued}</Badge>;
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

      {error && (
        <Callout tone="danger">{error}</Callout>
      )}

      {loading && projects.length === 0 ? (
        <StemProjectsCardSkeleton label={t.stems.loadingProjects} />
      ) : projects.length === 0 ? (
        <Card variant="panel" padding="md">
          <EmptyState icon={<Layers size={22} />} title={t.stems.noProjects} description={t.stems.noProjectsDesc} />
        </Card>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(66),1fr))] gap-4">
          {projects.map((project) => (
            <Card key={project.id} padding="sm" className="flex flex-col gap-3">
              {/* Title and status */}
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  {editingProjectId === project.id ? (
                    <div className="flex gap-1.5">
                      <TextField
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
                      <Button size="sm" onClick={() => handleSaveRename(project.id)}>
                        {t.common.save}
                      </Button>
                    </div>
                  ) : (
                    <h3 className="truncate text-base font-extrabold text-fg" title={project.title}>
                      <button type="button" onClick={() => onOpenProject(project.id)} className="max-w-full truncate text-left">
                        {project.title}
                      </button>
                    </h3>
                  )}

                  <p className="mt-0.5 truncate text-ui text-fg-secondary">
                    {project.artist} • {project.album}
                  </p>
                </div>

                {statusBadge(project)}
              </div>

              {/* Technical info */}
              <div className="flex items-center gap-3.5 border-t border-line pt-2 text-xs text-fg-muted">
                <span className="flex items-center gap-1">
                  <Layers size={13} /> {fmt(t.stems.tracksCount, project.channels.length)}
                </span>
                <span className="flex items-center gap-1">
                  <HardDrive size={13} /> {formatBytes(project.disk_size_bytes)}
                </span>
              </div>

              {/* Action buttons */}
              <div className="mt-auto flex items-center justify-between pt-1.5">
                <Button onClick={() => onOpenProject(project.id)}>
                  <Play fill="currentColor" />
                  {t.stems.openStudio}
                </Button>

                <div className="flex gap-1">
                  <IconButton size="sm" label={t.stems.renameProject} onClick={() => handleStartRename(project)}>
                    <Edit3 />
                  </IconButton>
                  <IconButton
                    size="sm"
                    label={t.stems.deleteProject}
                    onClick={() => setPendingDelete({ id: project.id, title: project.title })}
                    className="hover:text-accent-red"
                  >
                    <Trash2 />
                  </IconButton>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
        icon={<Trash2 size={20} />}
        title={t.stems.deleteProject}
        message={fmt(t.stems.deleteConfirm, pendingDelete?.title ?? '')}
        confirmLabel={t.stems.deleteProject}
        cancelLabel={t.common.cancel}
      />
    </ViewPage>
  );
};
