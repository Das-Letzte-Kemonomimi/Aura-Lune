import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AboutSettingsView } from './AboutSettingsView';
import { getTranslations } from '../../i18n';

const loc = getTranslations('en');

const renderAbout = (onOpenHealthCheck = vi.fn()) =>
  render(
    <AboutSettingsView
      appIconStyle="classic"
      appVersion="1.2.3"
      buildInfo={null}
      language="en"
      loc={loc}
      onOpenHealthCheck={onOpenHealthCheck}
    />,
  );

describe('AboutSettingsView', () => {
  afterEach(cleanup);

  it('keeps the Health Check button', () => {
    const onOpenHealthCheck = vi.fn();
    renderAbout(onOpenHealthCheck);
    fireEvent.click(screen.getByRole('button', { name: loc.healthCheck.title }));
    expect(onOpenHealthCheck).toHaveBeenCalledTimes(1);
  });
});
