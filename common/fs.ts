// Needed for test:
// eslint-disable-next-line @typescript-eslint/no-var-requires
const path = require('path');
import fse from 'fs-extra';
import { thumbnailFormat } from '../common/config';
import { IS_DEV } from './process';
import { IMG_EXTENSIONS_TYPE } from 'src/api/file';

export function getThumbnailPath(filePath: string, thumbnailDirectory: string): string {
  const baseFilename = path.basename(filePath, path.extname(filePath));

  // Hash is needed to avoid files with the same name to clash with each other, when they come from different paths
  const hash = hashString(filePath);

  return path.join(thumbnailDirectory, `${baseFilename}-${hash}.${thumbnailFormat}`);
}

/** Use this for any <img src attribute! */
export function encodeFilePath(filePath: string): string {
  if (filePath.startsWith('data:image') || filePath.startsWith('blob:')) {
    return filePath;
  }
  // Take into account weird file names like "C:/Images/https_%2F%2Fcdn/.../my-image.jpg"
  const basename = path.basename(filePath);
  let basepath = filePath.slice(0, filePath.length - basename.length);
  let filename = filePath.slice(basepath.length);
  // but don't encode url params, we need those to stay intact, e.g. myImage.jpg?v=1
  // unix allows question marks in filenames though, not bothering with that
  let params = '';
  const paramsIndex = filename.lastIndexOf('?');
  // can't be first char of filname, so > 0
  if (paramsIndex > 0) {
    params = filename.slice(paramsIndex);
    filename = filename.slice(0, paramsIndex);
  }
  // edge case for #
  // TODO: there must be others edge cases like this. Why is this so hard? Is there no built-in function for this?
  basepath = basepath.replace(/#/g, '%23');
  return `file://${basepath}${encodeURIComponent(filename)}${params}`;
}

export async function isDirEmpty(dir: string) {
  const dirContents = await fse.readdir(dir);
  return dirContents.length === 0 || (dirContents.length === 1 && dirContents[0] === '.DS_Store');
}

const VideoExtensions = ['webm', 'mp4', 'ogg'] as const satisfies readonly IMG_EXTENSIONS_TYPE[];
export type VideoExtensionsType = (typeof VideoExtensions)[number];

export function isFileExtensionVideo(
  fileExtension: IMG_EXTENSIONS_TYPE,
): fileExtension is VideoExtensionsType {
  return (VideoExtensions as readonly IMG_EXTENSIONS_TYPE[]).includes(fileExtension);
}

const NativeImageCompatibleExtensions = [
  'png',
  'jpg',
  'jpeg',
  'jfif',
] as const satisfies readonly IMG_EXTENSIONS_TYPE[];
export type NativeImageCompatibleExtensionsType = (typeof NativeImageCompatibleExtensions)[number];

export function isNativeImageCompatible(
  fileExtension: IMG_EXTENSIONS_TYPE,
): fileExtension is NativeImageCompatibleExtensionsType {
  return (NativeImageCompatibleExtensions as readonly IMG_EXTENSIONS_TYPE[]).includes(
    fileExtension,
  );
}

function hashString(s: string) {
  let hash = 0;
  let chr = 0;
  if (s.length === 0) {
    return hash;
  }
  for (let i = 0; i < s.length; i++) {
    chr = s.charCodeAt(i);
    // tslint:disable-next-line: no-bitwise
    hash = (hash << 5) - hash + chr;
    // tslint:disable-next-line: no-bitwise
    hash |= 0; // Convert to 32bit integer
  }
  return hash;
}

/** Runtime layout used to resolve a resource declared in `build.extraResources`. */
export type ExtraResourceLayout = {
  /** True when the app runs from source (electron-vite dev). */
  isDev: boolean;
  /** Project root; only used for the development layout. */
  projectRoot: string;
  /** Electron's `process.resourcesPath`; required for the packaged layout. */
  resourcesPath?: string;
};

/**
 * Resolves a path inside the `extraResources` tree for a given runtime layout.
 *
 * electron-builder copies every `extraResources` entry preserving its path
 * relative to the project root, so `resources/themes` ends up at
 * `<process.resourcesPath>/resources/themes`, and
 * `resources/exiftool/exiftool.exe` at
 * `<process.resourcesPath>/resources/exiftool/exiftool.exe`. The resolver must
 * not fall back to a build-machine path: a missing packaged resource has to
 * stay missing (and be reported), not resolve under the source tree.
 *
 * Pure by design so both layouts can be unit-tested without Electron.
 */
export function resolveExtraResourcePath(
  resourcePath: string,
  { isDev, projectRoot, resourcesPath }: ExtraResourceLayout,
): string {
  if (isDev) {
    return path.join(projectRoot, 'resources', resourcePath);
  }
  if (!resourcesPath) {
    throw new Error(
      `Cannot resolve extra resource "${resourcePath}" outside Electron: process.resourcesPath is not available.`,
    );
  }
  return path.join(resourcesPath, 'resources', resourcePath);
}

/**
 * Gets the path to a resource set up in `"extraResources"` in the package.json.
 * See https://www.electron.build/configuration/contents#extraresources
 * @param resourcePath Path relative to the `resources/` directory, e.g. `"themes/myTheme.css"`
 */
export function getExtraResourcePath(resourcePath: string): string {
  // `__PROJECT_ROOT__` is injected by Vite's `define`; it does not exist when
  // this module runs unbundled (unit tests, plain Node).
  // it is the only reliable development root for both the main and the
  // renderer bundles, and packaged builds never read it because they resolve
  // from `process.resourcesPath` instead.
  const projectRoot = typeof __PROJECT_ROOT__ !== 'undefined' ? __PROJECT_ROOT__ : process.cwd();
  return resolveExtraResourcePath(resourcePath, {
    // Outside Electron there is no `resourcesPath`; use the source layout so
    // unit tests can still import consumers such as ExifIO.
    isDev: IS_DEV || !process.resourcesPath,
    projectRoot,
    resourcesPath: process.resourcesPath,
  });
}
