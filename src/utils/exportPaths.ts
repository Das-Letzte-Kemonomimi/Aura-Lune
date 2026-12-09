/** Path helpers for the export dialog. Plain strings only: the paths come from the OS file pickers. */

/** A path without a `file://` prefix, percent-decoded where it can be. */
export function stripFileScheme(path: string): string {
  if (!path.startsWith('file://')) return path;
  const raw = path.replace(/^file:\/\//, '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** The folder of a path, without a trailing slash; `''` when it has none. */
export function dirnameOf(path: string): string {
  const index = path.lastIndexOf('/');
  if (index <= 0) return index === 0 ? '/' : '';
  return path.slice(0, index);
}

/**
 * Where an export goes unless the user says otherwise: next to the source file with the new
 * extension, or in the folder used last. Empty when neither is known (the user must choose).
 * A conversion to the source's own format gets `_converted`, so it never targets the source.
 */
export function defaultExportPath(source: string | null | undefined, format: string, lastDir: string): string {
  const ext = format.toLowerCase();
  const cleanSource = source ? stripFileScheme(source) : '';
  if (cleanSource) {
    const dot = cleanSource.lastIndexOf('.');
    const slash = cleanSource.lastIndexOf('/');
    const base = dot > slash + 1 ? cleanSource.slice(0, dot) : cleanSource;
    const target = `${base}.${ext}`;
    return target === cleanSource ? `${base}_converted.${ext}` : target;
  }
  if (!lastDir) return '';
  return `${lastDir.replace(/\/+$/, '')}/converted.${ext}`;
}
