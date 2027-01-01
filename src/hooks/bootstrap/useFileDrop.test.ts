import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useFileDrop } from './useFileDrop';

type DragDropHandler = (event: { payload: { type: string; paths?: string[] } }) => void;

const tauri = vi.hoisted(() => ({
  webview: null as DragDropHandler | null,
  unlistenWebview: null as (() => void) | null,
  unlistenWindow: null as (() => void) | null,
}));

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (handler: DragDropHandler) => {
      tauri.webview = handler;
      return Promise.resolve(() => tauri.unlistenWebview?.());
    },
  }),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onDragDropEvent: () => Promise.resolve(() => tauri.unlistenWindow?.()),
  }),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: () => Promise.resolve(() => {}),
}));

interface DropData {
  /** Absolute paths as WebKitGTK adds them to each dropped `File`; `null` is a standard `File` without one. */
  files?: (string | null)[];
  uriList?: string;
  types?: string[];
  relatedTarget?: EventTarget | null;
}

/** jsdom has no `DragEvent`, so a plain event carries what the hook reads. */
function dragEvent(type: string, data: DropData = {}): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const files = (data.files ?? []).map((path) => (path === null ? {} : { path }));
  Object.assign(event, {
    relatedTarget: data.relatedTarget,
    dataTransfer: {
      types: data.types ?? ['Files'],
      files,
      getData: (format: string) => (format === 'text/uri-list' ? (data.uriList ?? '') : ''),
    },
  });
  return event;
}

function fire(type: string, data?: DropData): Event {
  const event = dragEvent(type, data);
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

function mount(overrides: Partial<Parameters<typeof useFileDrop>[0]> = {}) {
  const handleDropPaths = vi.fn().mockResolvedValue(undefined);
  const view = renderHook((props: Partial<Parameters<typeof useFileDrop>[0]>) => 
    useFileDrop({ handleDropPaths, isWallpaperDropActive: false, onDropWallpaperPath: vi.fn(), ...props }), {
    initialProps: overrides,
  });
  return { handleDropPaths, ...view };
}

describe('useFileDrop', () => {
  beforeEach(() => {
    tauri.webview = null;
    tauri.unlistenWebview = null;
    tauri.unlistenWindow = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('a drop from the page itself', () => {
    it('takes the paths WebKitGTK puts on the dropped files', () => {
      const { handleDropPaths } = mount();

      const drop = fire('drop', { files: ['/music/a.flac', '/music/b.mp3'] });

      expect(handleDropPaths).toHaveBeenCalledTimes(1);
      expect(handleDropPaths).toHaveBeenCalledWith(['/music/a.flac', '/music/b.mp3']);
      // Otherwise the WebView would navigate to the dropped file and unload the app.
      expect(drop.defaultPrevented).toBe(true);
    });

    it('reads a URI list: decodes file links, keeps bare paths, skips comments and web links', () => {
      const { handleDropPaths } = mount();

      fire('drop', {
        files: [null],
        uriList: [
          '# dropped from a file manager',
          'file:///music/My%20Album/01%20-%20Intro.flac',
          'file://localhost/music/two.ogg',
          '  /music/three.wav  ',
          'C:\\Music\\four.mp3',
          'https://example.com/five.mp3',
          '',
        ].join('\r\n'),
      });

      expect(handleDropPaths).toHaveBeenCalledWith([
        '/music/My Album/01 - Intro.flac',
        '/music/two.ogg',
        '/music/three.wav',
        'C:\\Music\\four.mp3',
      ]);
    });

    it('lists a file once when both the file and the URI list name it', () => {
      const { handleDropPaths } = mount();

      fire('drop', {
        files: ['/music/a b.flac'],
        uriList: 'file:///music/a%20b.flac\n/music/a b.flac\nfile:///music/c.flac',
      });

      expect(handleDropPaths).toHaveBeenCalledWith(['/music/a b.flac', '/music/c.flac']);
    });

    it('keeps a name with a stray percent sign as it was written', () => {
      const { handleDropPaths } = mount();

      fire('drop', { uriList: 'file:///music/100%.flac' });

      expect(handleDropPaths).toHaveBeenCalledWith(['/music/100%.flac']);
    });

    it('does nothing when the drop carries no local file', () => {
      const { handleDropPaths, result } = mount();
      fire('dragover');
      expect(result.current.isDraggingOver).toBe(true);

      fire('drop', { files: [null], uriList: 'https://example.com/song.mp3' });

      expect(handleDropPaths).not.toHaveBeenCalled();
      expect(result.current.isDraggingOver).toBe(false);
    });
  });

  describe('one drop reported twice', () => {
    it('adds the files once when the page and the window both report it', async () => {
      const { handleDropPaths } = mount();
      await act(async () => {});

      fire('drop', { files: ['/music/a.flac', '/music/b.flac'] });
      act(() => {
        tauri.webview?.({ payload: { type: 'drop', paths: ['/music/b.flac', '/music/a.flac'] } });
      });

      expect(handleDropPaths).toHaveBeenCalledTimes(1);
    });

    it('adds the same files again when they are dropped a second later', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(10_000);
      const { handleDropPaths } = mount();

      fire('drop', { files: ['/music/a.flac'] });
      vi.setSystemTime(10_999);
      fire('drop', { files: ['/music/a.flac'] });
      expect(handleDropPaths).toHaveBeenCalledTimes(1);

      vi.setSystemTime(11_000);
      fire('drop', { files: ['/music/a.flac'] });
      expect(handleDropPaths).toHaveBeenCalledTimes(2);
    });

    it('adds a different set of files right away', () => {
      const { handleDropPaths } = mount();

      fire('drop', { files: ['/music/a.flac'] });
      fire('drop', { files: ['/music/a.flac', '/music/b.flac'] });

      expect(handleDropPaths).toHaveBeenCalledTimes(2);
    });
  });

  describe('the drop hint', () => {
    it('shows while files are dragged over the window and hides on Escape', () => {
      const { result } = mount();

      const over = fire('dragover');
      expect(result.current.isDraggingOver).toBe(true);
      // Without this the browser refuses the drop.
      expect(over.defaultPrevented).toBe(true);

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(result.current.isDraggingOver).toBe(false);
    });

    it('stays hidden for dragged text', () => {
      const { result } = mount();

      fire('dragover', { types: ['text/plain'] });

      expect(result.current.isDraggingOver).toBe(false);
    });

    it('stays hidden while something inside the app is dragged, and shows again afterwards', () => {
      const { result } = mount();

      fire('dragstart');
      fire('dragover');
      expect(result.current.isDraggingOver).toBe(false);

      fire('dragend');
      fire('dragover');
      expect(result.current.isDraggingOver).toBe(true);
    });

    it('hides when the pointer leaves the window, not when it crosses an element inside it', () => {
      const { result } = mount();
      fire('dragover');

      fire('dragleave', { relatedTarget: document.body });
      expect(result.current.isDraggingOver).toBe(true);

      fire('dragleave', { relatedTarget: null });
      expect(result.current.isDraggingOver).toBe(false);
    });
  });

  describe('while the theme screen asks for a wallpaper', () => {
    it('shows the wallpaper hint and hands over the first picture', () => {
      const onDropWallpaperPath = vi.fn().mockResolvedValue(undefined);
      const { handleDropPaths, result } = mount({ isWallpaperDropActive: true, onDropWallpaperPath });

      fire('dragover');
      expect(result.current.isDraggingWallpaper).toBe(true);
      expect(result.current.isDraggingOver).toBe(false);

      fire('drop', { files: ['/music/a.flac', '/pictures/sky.webp', '/pictures/sea.png'] });

      expect(onDropWallpaperPath).toHaveBeenCalledTimes(1);
      expect(onDropWallpaperPath).toHaveBeenCalledWith('/pictures/sky.webp');
      expect(handleDropPaths).not.toHaveBeenCalled();
      expect(result.current.isDraggingWallpaper).toBe(false);
    });

    it('adds the files as music when none of them is a picture or video', () => {
      const onDropWallpaperPath = vi.fn().mockResolvedValue(undefined);
      const { handleDropPaths } = mount({ isWallpaperDropActive: true, onDropWallpaperPath });

      fire('drop', { files: ['/music/a.flac'] });

      expect(onDropWallpaperPath).not.toHaveBeenCalled();
      expect(handleDropPaths).toHaveBeenCalledWith(['/music/a.flac']);
    });

    it('drops the wallpaper hint and treats pictures as files once the theme screen closes', () => {
      const onDropWallpaperPath = vi.fn().mockResolvedValue(undefined);
      const { handleDropPaths, result, rerender } = mount({ isWallpaperDropActive: true, onDropWallpaperPath });
      fire('dragover');
      expect(result.current.isDraggingWallpaper).toBe(true);

      rerender({ isWallpaperDropActive: false, onDropWallpaperPath });
      expect(result.current.isDraggingWallpaper).toBe(false);

      fire('drop', { files: ['/pictures/sky.webp'] });
      expect(onDropWallpaperPath).not.toHaveBeenCalled();
      expect(handleDropPaths).toHaveBeenCalledWith(['/pictures/sky.webp']);
    });
  });

  it('stops listening when it unmounts', async () => {
    tauri.unlistenWebview = vi.fn();
    tauri.unlistenWindow = vi.fn();
    const { handleDropPaths, unmount } = mount();
    await act(async () => {});

    unmount();
    window.dispatchEvent(dragEvent('drop', { files: ['/music/a.flac'] }));
    tauri.webview?.({ payload: { type: 'drop', paths: ['/music/b.flac'] } });

    expect(handleDropPaths).not.toHaveBeenCalled();
    expect(tauri.unlistenWebview).toHaveBeenCalledTimes(1);
    expect(tauri.unlistenWindow).toHaveBeenCalledTimes(1);
  });
});
