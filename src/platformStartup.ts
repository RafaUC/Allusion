import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { App } from 'electron';
import { IS_DEV } from '../common/process';

/**
 * Electron picks its display backend before the main script runs, and
 * `app.commandLine.appendSwitch('ozone-platform', ...)` cannot change that
 * choice. Native Wayland also forbids clients from positioning top-level
 * windows or reading the global cursor, which floating dock panels need for
 * moving, resizing and persisting desktop coordinates. On Linux Wayland
 * sessions with XWayland available, relaunch the process under X11 instead.
 * Windows and macOS keep their native backends.
 */
export const X11_OZONE_ARG = '--ozone-platform=x11';
const X11_RELAUNCH_ENV = 'ALLUSION_X11_RELAUNCHED';
const NATIVE_WAYLAND_ENV = 'ALLUSION_NATIVE_WAYLAND';
const RELAUNCH_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

export interface DisplayBackendContext {
  platform: NodeJS.Platform;
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  selectedOzonePlatform: string;
}

/** True when this process should restart with the X11 Ozone backend. */
export function shouldRelaunchForX11Backend(context: DisplayBackendContext): boolean {
  if (context.platform !== 'linux') {
    return false;
  }
  if (context.env[NATIVE_WAYLAND_ENV] === '1' || context.env[X11_RELAUNCH_ENV] === '1') {
    return false;
  }
  if (context.selectedOzonePlatform !== 'wayland' || !context.env.DISPLAY) {
    return false;
  }
  return true;
}

/**
 * Builds the relaunch arguments for an X11 process. Every previous Ozone
 * platform choice is removed, including an explicit Wayland request, so
 * Chromium sees one deterministic value.
 */
export function relaunchArgsWithX11Backend(argv: readonly string[]): string[] {
  const args: string[] = [];
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--ozone-platform' || arg === '--ozone-platform-hint') {
      // The value is the next argument.
      index += 1;
      continue;
    }
    if (arg.startsWith('--ozone-platform=') || arg.startsWith('--ozone-platform-hint=')) {
      continue;
    }
    args.push(arg);
  }
  args.push(X11_OZONE_ARG);
  return args;
}

function ozonePlatformFromArgv(argv: readonly string[]): string {
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--ozone-platform') {
      return argv[index + 1] ?? '';
    }
    if (arg.startsWith('--ozone-platform=')) {
      return arg.slice('--ozone-platform='.length);
    }
  }
  return '';
}

function readSelectedOzonePlatform(app: App): string {
  const requested = ozonePlatformFromArgv(process.argv);
  if (requested) {
    return requested;
  }
  // Electron writes the backend it selected back into its command line.
  const selected = app.commandLine.getSwitchValue('ozone-platform');
  if (selected) {
    return selected;
  }
  // Fallback for runtimes that do not publish the selected backend: mirror
  // Electron's own display-server selection order.
  const runtimeDir = process.env.XDG_RUNTIME_DIR;
  const waylandReachable =
    Boolean(process.env.WAYLAND_SOCKET) ||
    (process.env.WAYLAND_DISPLAY !== undefined
      ? process.env.WAYLAND_DISPLAY.length > 0
      : Boolean(runtimeDir && fs.existsSync(path.join(runtimeDir, 'wayland-0'))));
  const x11Reachable = Boolean(process.env.DISPLAY);
  if (waylandReachable && !x11Reachable) {
    return 'wayland';
  }
  if (!waylandReachable) {
    return 'x11';
  }
  return process.env.XDG_SESSION_TYPE === 'wayland' ? 'wayland' : 'x11';
}

function spawnDevChild(app: App, args: string[]): void {
  // electron-vite owns the Vite dev server and exits when its Electron child
  // exits, which would leave the relaunched app pointing at a dead URL. Keep
  // this process alive as a thin wrapper and run the X11 Electron child in its
  // place so the dev server stays available.
  const child = spawn(process.execPath, args, {
    stdio: 'inherit',
    env: { ...process.env, [X11_RELAUNCH_ENV]: '1' },
  });
  const forwardSignal = (signal: NodeJS.Signals) => {
    try {
      child.kill(signal);
    } catch {
      // The child may already have exited.
    }
  };
  for (const signal of RELAUNCH_SIGNALS) {
    process.once(signal, () => forwardSignal(signal));
  }
  child.once('exit', (code, signal) => {
    app.exit(code ?? (signal ? 1 : 0));
  });
  child.once('error', (error) => {
    console.error('Could not relaunch with the X11 display backend', error);
    app.exit(1);
  });
}

/**
 * Applies the startup display-backend policy.
 *
 * Returns true when the current process should start the application, or
 * false when it has relaunched or is only wrapping the relaunched child.
 */
export function preparePlatformStartup(app: App): boolean {
  const context: DisplayBackendContext = {
    platform: process.platform,
    argv: process.argv,
    env: process.env,
    selectedOzonePlatform: readSelectedOzonePlatform(app),
  };
  if (!shouldRelaunchForX11Backend(context)) {
    return true;
  }
  const args = relaunchArgsWithX11Backend(process.argv);
  if (IS_DEV) {
    spawnDevChild(app, args);
  } else {
    app.relaunch({ args });
    app.exit(0);
  }
  return false;
}
