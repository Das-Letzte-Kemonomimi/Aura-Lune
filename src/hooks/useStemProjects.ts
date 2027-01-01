import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import type { StemProject, StemProjectProgressPayload } from '../types/analysis';
import { fmt } from '../utils/fmt';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';

/** The stem projects library: the list, its live separation progress, delete and rename. */
export function useStemProjects(loc: Translations) {
  const [projects, setProjects] = useState<StemProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setProjects(await invoke<StemProject[]>('list_stem_projects'));
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => void loadProjects(), [loadProjects]);

  const updateProject = (id: number, change: Partial<StemProject>) =>
    setProjects((prev) => prev.map((project) => (project.id === id ? { ...project, ...change } : project)));

  useTauriEvent<StemProjectProgressPayload>(
    'auralune://stem-project-progress',
    ({ project_id: id, status, progress }) => {
      updateProject(id, { status, progress });
      if (status === 'ready') void loadProjects();
    },
  );

  const deleteProject = useStableCallback(async (id: number) => {
    try {
      await invoke('delete_stem_project', { projectId: id });
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (err: unknown) {
      setError(fmt(loc.stems.deleteError, errorMessage(err)));
    }
  });

  /** Resolves `false` when the rename failed, so the caller can keep its editor open. */
  const renameProject = useStableCallback(async (id: number, title: string) => {
    try {
      await invoke('rename_stem_project', { projectId: id, title });
      updateProject(id, { title });
      return true;
    } catch (err: unknown) {
      setError(fmt(loc.stems.renameError, errorMessage(err)));
      return false;
    }
  });

  return { projects, loading, error, deleteProject, renameProject };
}
