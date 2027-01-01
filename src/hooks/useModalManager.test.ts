import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useModalManager } from './useModalManager';
import { requestOpenSettings } from '../state/settingsNavigation';

describe('useModalManager', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('opens settings with specific tab', () => {
    const { result } = renderHook(() => useModalManager());

    act(() => {
      result.current.openSettings('devices');
    });

    expect(result.current.isSettingsOpen).toBe(true);
    expect(result.current.settingsTab).toBe('audio');
  });

  it('opens settings on the tab another component requests', () => {
    const { result } = renderHook(() => useModalManager());
    act(() => requestOpenSettings('tools'));
    expect(result.current.isSettingsOpen).toBe(true);
    expect(result.current.settingsTab).toBe('tools');
  });

  it('remembers the last settings tab across mounts', () => {
    const first = renderHook(() => useModalManager());
    act(() => first.result.current.openSettings('integrations'));
    first.unmount();
    const second = renderHook(() => useModalManager());
    expect(second.result.current.settingsTab).toBe('integrations');
  });

  it('maps a legacy stored tab id to its new tab', () => {
    localStorage.setItem('auralune_settings_tab', 'themes');
    const { result } = renderHook(() => useModalManager());
    expect(result.current.settingsTab).toBe('appearance');
  });
});
