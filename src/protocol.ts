import path from 'path';

export const APP_PROTOCOL = 'app';
export const APP_HOST = 'localhost';

const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.gif': 'image/gif',
  '.html': 'text/html',
  '.icns': 'image/x-icns',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export function getContentType(filePath: string): string {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

export function isAllowedAppProtocolMethod(method: string): boolean {
  return method.toUpperCase() === 'GET';
}

/**
 * Only blank documents and the app's own renderer origin may be opened as
 * app windows. Child windows (floats, dialogs, settings/help/about) all start
 * from `about:blank` (`window.open('', frameName)`), while a navigation to the
 * renderer is allowed only on the packaged app protocol or the dev server.
 */
export function isAllowedChildWindowUrl(url: string, devRendererUrl?: string): boolean {
  if (url === '' || url === 'about:blank') {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === `${APP_PROTOCOL}:` && parsed.host === APP_HOST) {
    return true;
  }
  if (devRendererUrl) {
    try {
      return parsed.origin === new URL(devRendererUrl).origin;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Resolves an `app://` request URL to a file inside `rendererDir`.
 *
 * Returns `null` when the request must be rejected: wrong host, malformed URL,
 * or a path that escapes the renderer root (including encoded traversal).
 * The caller is responsible for method checks and serving.
 */
export function getRendererFilePath(requestUrl: string, rendererDir: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }

  if (url.protocol !== `${APP_PROTOCOL}:` || url.host !== APP_HOST) {
    return null;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }

  // Reject control characters and backslashes. Backslashes are path separators
  // on Windows and must not reach path resolution; `%5c` decodes to `\`.
  if (pathname.includes('\0') || pathname.includes('\\')) {
    return null;
  }

  // Reject traversal segments before normalization. The URL parser and
  // path.posix.normalize can both collapse `..` into a safe-looking path; we
  // reject the attempt outright so encoded traversals never reach the FS.
  const rawSegments = pathname.split('/');
  if (rawSegments.some((segment) => segment === '..' || segment === '.')) {
    return null;
  }

  // Treat the URL path as a POSIX-style path rooted at the renderer directory.
  const normalizedPath = path.posix.normalize(pathname);
  if (!normalizedPath.startsWith('/')) {
    return null;
  }

  const relativePath = normalizedPath === '/' ? 'index.html' : normalizedPath.slice(1);
  const segments = relativePath.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return null;
  }

  const root = path.resolve(rendererDir);
  const resolvedPath = path.resolve(root, ...segments);
  const relativeToRoot = path.relative(root, resolvedPath);
  if (
    relativeToRoot === '..' ||
    relativeToRoot.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeToRoot)
  ) {
    return null;
  }

  return resolvedPath;
}
