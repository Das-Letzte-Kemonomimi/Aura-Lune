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
  let plain = path.replace(/^file:\/\/(?:localhost(?=\/))?/i, '');
  try {
    plain = decodeURIComponent(plain);
  } catch {
    // A broken % escape: the text as it is may still be the name of the file.
  }
  return plain.replace(WINDOWS_DRIVE_URI_PATH_RE, '$1');
}

const lastSeparator = (path: string) => Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));

/** A path without the extension of its file name; a dot in a folder name or at the start of the name stays. */
export function withoutExtension(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot > lastSeparator(path) + 1 ? path.slice(0, dot) : path;
}

/** The final file or folder name of a path, handling both `/` and `\` separators. */
export function basenameOf(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, '');
  if (!trimmed) return path;
  return trimmed.slice(lastSeparator(trimmed) + 1);
}

/** The folder of a path, without a trailing separator; `''` when it has none. */
export function dirnameOf(path: string): string {
  const index = lastSeparator(path);
  // A root (`/`, `C:\`) keeps its separator.
  const isRoot = index === 0 || (index === 2 && /^[A-Za-z]:/.test(path));
  return path.slice(0, isRoot ? index + 1 : Math.max(0, index));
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
  const ignoresCase = isWindowsPath(root) || isWindowsPath(candidate);
  const normalize = (path: string) => {
    const unified = path.replaceAll('/', '\\').replace(/\\+$/, '');
    return ignoresCase ? unified.toLowerCase() : unified;
  };
  const folder = normalize(root);
  return folder !== '' && `${normalize(candidate)}\\`.startsWith(`${folder}\\`);
}

/**
 * Where an export goes unless the user says otherwise: next to the source file with the new
 * extension, or in the folder used last. Empty when neither is known (the user must choose).
 * A conversion to the source's own format gets `_converted`, so it never targets the source.
 */
export function defaultExportPath(source: string | null | undefined, format: string, lastDir: string): string {
  const ext = format.toLowerCase();
  if (source) return exportPathNextTo(source, ext);
  return lastDir ? joinPath(lastDir, `converted.${ext}`) : '';
}

/** `rename` changes the file name, which comes without its extension. */
export function exportPathNextTo(source: string, ext: string, rename = (base: string) => base): string {
  const path = stripFileScheme(source);
  const base = rename(withoutExtension(path));
  return `${base}.${ext}` === path ? `${base}_converted.${ext}` : `${base}.${ext}`;
}
