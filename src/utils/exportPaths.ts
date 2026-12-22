/** Path helpers for the export dialog and cross-platform UI display. Plain strings only. */

const WINDOWS_DRIVE_URI_PATH_RE = /^\/([A-Za-z]:[/\\])/;
const WINDOWS_ABS_PATH_RE = /^(?:[A-Za-z]:[/\\]|\\\\)/;

/** Whether `path` looks like a Windows absolute or UNC path (`C:\...`, `C:/...`, `\\server\share`). */
export function isWindowsPath(path: string): boolean {
  return WINDOWS_ABS_PATH_RE.test(path);
}

/** A path without a `file://` prefix (including Windows `file:///C:/...`), percent-decoded where it can be. */
export function stripFileScheme(path: string): string {
  if (!/^file:\/\//i.test(path)) return path;
  let raw = path.replace(/^file:\/\//i, '');
  if (/^localhost\//i.test(raw)) {
    raw = raw.slice('localhost'.length);
  }
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  return decoded.replace(WINDOWS_DRIVE_URI_PATH_RE, '$1');
}

/** The final file or folder name of a path, handling both `/` and `\` separators. */
export function basenameOf(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, '');
  if (!trimmed) return path;
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return index >= 0 ? trimmed.slice(index + 1) : trimmed;
}

/** The folder of a path, without a trailing separator; `''` when it has none. */
export function dirnameOf(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (index < 0) return '';
  if (index === 0) return path[0];
  // Preserve Windows drive root (`C:\` or `C:/`).
  if (index === 2 && /^[A-Za-z]:$/.test(path.slice(0, 2))) {
    return path.slice(0, 3);
  }
  return path.slice(0, index);
}

/** Joins `dir` and `name` using the directory's native separator without duplicating slashes. */
export function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  const base = dir.replace(/[/\\]+$/, '');
  const cleanName = name.replace(/^[/\\]+/, '');
  return `${base}${sep}${cleanName}`;
}

/** Whether `candidate` equals or lies inside `root` (separator-aware, case-insensitive on Windows paths). */
export function isPathUnder(candidate: string, root: string): boolean {
  const cNorm = candidate.replace(/[/\\]+$/, '').replaceAll('/', '\\');
  const rNorm = root.replace(/[/\\]+$/, '').replaceAll('/', '\\');
  if (!rNorm) return false;
  if (isWindowsPath(root) || isWindowsPath(candidate)) {
    const cLower = cNorm.toLowerCase();
    const rLower = rNorm.toLowerCase();
    return cLower === rLower || cLower.startsWith(`${rLower}\\`);
  }
  return cNorm === rNorm || cNorm.startsWith(`${rNorm}\\`);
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
    const slash = Math.max(cleanSource.lastIndexOf('/'), cleanSource.lastIndexOf('\\'));
    const base = dot > slash + 1 ? cleanSource.slice(0, dot) : cleanSource;
    const target = `${base}.${ext}`;
    return target === cleanSource ? `${base}_converted.${ext}` : target;
  }
  if (!lastDir) return '';
  return joinPath(lastDir, `converted.${ext}`);
}
