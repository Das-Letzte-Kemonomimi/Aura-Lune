import type React from 'react';

export interface CommandItem {
  id: string;
  type: 'track' | 'album' | 'artist' | 'action';
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  badge?: string;
  onExecute: () => void;
  onSecondaryExecute?: () => void;
}
