/// <reference types="jest" />
import path from 'path';
import fse from 'fs-extra';
import { getExtraResourcePath, resolveExtraResourcePath } from '../common/fs';

describe('extra resource paths', () => {
  const buildMachineRoot = path.resolve(path.sep, 'build-machine', 'Allusion');
  const installedResources = path.resolve(path.sep, 'installed', 'Allusion', 'resources');

  describe('resolveExtraResourcePath', () => {
    it('resolves the development layout under the project root', () => {
      expect(
        resolveExtraResourcePath('exiftool/exiftool.exe', {
          isDev: true,
          projectRoot: buildMachineRoot,
          resourcesPath: installedResources,
        }),
      ).toBe(path.join(buildMachineRoot, 'resources', 'exiftool', 'exiftool.exe'));
    });

    it('resolves the packaged layout preserving the resources/ prefix', () => {
      // electron-builder keeps the `resources/` prefix, so the real packaged
      // path is <resourcesPath>/resources/... (see build.extraResources).
      expect(
        resolveExtraResourcePath('exiftool/exiftool.exe', {
          isDev: false,
          projectRoot: buildMachineRoot,
          resourcesPath: installedResources,
        }),
      ).toBe(path.join(installedResources, 'resources', 'exiftool', 'exiftool.exe'));
    });

    it('resolves preset themes in the packaged layout', () => {
      expect(
        resolveExtraResourcePath('themes', {
          isDev: false,
          projectRoot: buildMachineRoot,
          resourcesPath: installedResources,
        }),
      ).toBe(path.join(installedResources, 'resources', 'themes'));
    });

    it('never falls back to the build machine source tree when packaged', () => {
      const resolved = resolveExtraResourcePath('themes', {
        isDev: false,
        projectRoot: buildMachineRoot,
        resourcesPath: installedResources,
      });
      expect(resolved.startsWith(installedResources)).toBe(true);
      expect(resolved.includes('build-machine')).toBe(false);
    });

    it('keeps a missing packaged resource missing instead of redirecting it', () => {
      const resolved = resolveExtraResourcePath('themes/missing-theme.css', {
        isDev: false,
        projectRoot: buildMachineRoot,
        resourcesPath: installedResources,
      });
      expect(resolved).toBe(
        path.join(installedResources, 'resources', 'themes', 'missing-theme.css'),
      );
      expect(fse.existsSync(resolved)).toBe(false);
    });

    it('throws when a packaged layout has no resourcesPath', () => {
      expect(() =>
        resolveExtraResourcePath('themes', { isDev: false, projectRoot: buildMachineRoot }),
      ).toThrow(/process\.resourcesPath/);
    });
  });

  describe('getExtraResourcePath', () => {
    it('falls back to the source layout when Electron APIs are unavailable', () => {
      expect(getExtraResourcePath('themes')).toBe(path.join(process.cwd(), 'resources', 'themes'));
      expect(fse.existsSync(path.join(process.cwd(), 'resources', 'themes'))).toBe(true);
    });
  });
});
