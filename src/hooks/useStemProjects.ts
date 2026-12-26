import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import type { StemProject, StemProjectProgressPayload } from '../types/analysis';
import { fmt } from '../utils/fmt';
import { useTauriEvent } from './useTauriEvent';

/** The stem projects library: the list, its live separation progress, delete and rename. */
export function useStemProjects(loc: Translations) {
  const [projects, setProjects] = useState<StemProject[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await invoke<StemProject[]>('list_stem_projects');
      setProjects(list);
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useTauriEvent<StemProjectProgressPayload>('auralune://stem-project-progress', (payload) => {
    setProjects((prev) =>
      prev.map((p) =>
        p.id === payload.project_id
          ? { ...p, status: payload.status, progress: payload.progress }
          : p
      )
    );
    if (payload.status === 'ready') {
      void loadProjects();
    }
  });

  const deleteProject = useCallback(
    async (id: number) => {
      try {
        await invoke('delete_stem_project', { projectId: id });
        setProjects((prev) => prev.filter((p) => p.id !== id));
      } catch (err: unknown) {
        setError(fmt(loc.stems.deleteError, errorMessage(err)));
      }
    },
    [loc],
  );

  /** Resolves `false` when the rename failed, so the caller can keep its editor open. */
  const renameProject = useCallback(
    async (id: number, title: string) => {
      try {
        await invoke('rename_stem_project', { projectId: id, title });
        setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, title } : p)));
        return true;
      } catch (err: unknown) {
        setError(fmt(loc.stems.renameError, errorMessage(err)));
        return false;
      }
    },
    [loc],
  );

  return { projects, loading, error, deleteProject, renameProject };
}
