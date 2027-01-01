import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { AddRadioStationModal } from './AddRadioStationModal';
import { invokeMock } from '../../test/ipcMock';

describe('AddRadioStationModal', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('picks a local cover image, uploads to backend storage, and saves coverUrl', async () => {
    const storedMediaUrl = 'auralune-media://localhost/radio-cover/deadbeef.png';
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === 'pick_image_file') return '/home/user/Pictures/station.png';
      if (cmd === 'upload_radio_cover') return storedMediaUrl;
      return null;
    });

    const onSave = vi.fn();
    const onClose = vi.fn();
    render(
      <AddRadioStationModal
        currentLang="en"
        onClose={onClose}
        onSave={onSave}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText(/Touhou Memories Radio/i), {
      target: { value: 'Touhou Wave' },
    });
    fireEvent.change(screen.getByPlaceholderText(/stream\.server\.org/i), {
      target: { value: 'https://example.org/stream' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Choose cover image' }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('upload_radio_cover', {
        filePath: '/home/user/Pictures/station.png',
      });
    });

    const preview = await screen.findByRole('img', { name: 'Touhou Wave' });
    expect(preview.getAttribute('src')).toBe(storedMediaUrl);

    fireEvent.click(screen.getByRole('button', { name: 'Add Stream' }));
    expect(onSave).toHaveBeenCalledWith({
      name: 'Touhou Wave',
      url: 'https://example.org/stream',
      genre: 'Anime / J-Pop',
      coverUrl: storedMediaUrl,
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('marks an address that is not a web link and saves nothing', () => {
    const onSave = vi.fn();
    render(<AddRadioStationModal currentLang="en" onClose={vi.fn()} onSave={onSave} />);
    fireEvent.change(screen.getByPlaceholderText(/Touhou Memories Radio/i), { target: { value: 'Touhou Wave' } });
    const url = screen.getByPlaceholderText(/stream\.server\.org/i);
    fireEvent.change(url, { target: { value: 'example.org/stream' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add Stream' }));
    expect(url.getAttribute('aria-invalid')).toBe('true');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('deletes staged uploaded cover if the modal is cancelled', async () => {
    const storedMediaUrl = 'auralune-media://localhost/radio-cover/cafe1234.jpg';
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === 'pick_image_file') return '/tmp/station.jpg';
      if (cmd === 'upload_radio_cover') return storedMediaUrl;
      return null;
    });

    const onClose = vi.fn();
    render(
      <AddRadioStationModal
        currentLang="en"
        onClose={onClose}
        onSave={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Choose cover image' }));
    await screen.findByRole('button', { name: 'Change cover' });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(invokeMock).toHaveBeenCalledWith('delete_radio_cover', {
      coverUrl: storedMediaUrl,
    });
    expect(onClose).toHaveBeenCalled();
  });
});
