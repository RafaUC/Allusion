import {
  relaunchArgsWithX11Backend,
  shouldRelaunchForX11Backend,
  type DisplayBackendContext,
} from '../src/platformStartup';

function createContext(overrides: Partial<DisplayBackendContext> = {}): DisplayBackendContext {
  return {
    platform: 'linux',
    argv: ['electron', 'app.js'],
    env: { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' },
    selectedOzonePlatform: 'wayland',
    ...overrides,
  };
}

describe('unit', () => {
  describe('platform startup display backend', () => {
    it('should relaunch native Wayland on Linux when XWayland is available', () => {
      expect(shouldRelaunchForX11Backend(createContext())).toBe(true);
    });

    it('should leave other platforms and already X11 processes alone', () => {
      expect(shouldRelaunchForX11Backend(createContext({ platform: 'win32' }))).toBe(false);
      expect(shouldRelaunchForX11Backend(createContext({ platform: 'darwin' }))).toBe(false);
      expect(shouldRelaunchForX11Backend(createContext({ selectedOzonePlatform: 'x11' }))).toBe(
        false,
      );
    });

    it('should respect the opt-out and relaunch guard environment flags', () => {
      expect(
        shouldRelaunchForX11Backend(
          createContext({
            env: { DISPLAY: ':0', ALLUSION_NATIVE_WAYLAND: '1' },
          }),
        ),
      ).toBe(false);
      expect(
        shouldRelaunchForX11Backend(
          createContext({
            env: { DISPLAY: ':0', ALLUSION_X11_RELAUNCHED: '1' },
          }),
        ),
      ).toBe(false);
    });

    it('should not relaunch when no XWayland display is available', () => {
      expect(shouldRelaunchForX11Backend(createContext({ env: {} }))).toBe(false);
    });

    it('should replace any existing Ozone platform arguments and keep the rest', () => {
      expect(
        relaunchArgsWithX11Backend([
          '/usr/bin/electron',
          'app.js',
          '--inspect',
          '--ozone-platform=wayland',
          '--other',
          '--ozone-platform',
          'wayland',
          '--ozone-platform-hint=auto',
          '--ozone-platform-hint',
          'auto',
        ]),
      ).toEqual(['app.js', '--inspect', '--other', '--ozone-platform=x11']);
    });
  });
});
