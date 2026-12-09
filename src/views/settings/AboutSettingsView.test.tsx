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

  it('puts the no-warranty notice right after the links and before the tech list', () => {
    renderAbout();
    const links = screen.getByRole('region', { name: loc.settings.group.links });
    const notice = screen.getByText(loc.settings.disclaimerTitle);
    const tech = screen.getByRole('region', { name: loc.settings.group.builtWith });

    expect(links.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.compareDocumentPosition(tech) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('sets the long warranty text smaller than the body text', () => {
    renderAbout();
    const body = screen.getByText(loc.settings.disclaimerBody);
    expect(body.className).toContain('text-xs');
    expect(body.className).not.toContain('text-ui');
  });

  it('keeps the Health Check button', () => {
    const onOpenHealthCheck = vi.fn();
    renderAbout(onOpenHealthCheck);
    fireEvent.click(screen.getByRole('button', { name: loc.healthCheck.title }));
    expect(onOpenHealthCheck).toHaveBeenCalledTimes(1);
  });
});
