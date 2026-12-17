import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import svgr from 'vite-plugin-svgr'
import path from 'path'
import { execFileSync } from 'child_process'
import renderer from 'vite-plugin-electron-renderer'
const projectRoot = path.resolve(__dirname); // Don't like this, once we have a better separation of renderer and backend we should remove it

function readGit(args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    // Git is unavailable (source tarball, shallow tooling, etc.). The build
    // stamp falls back to a clearly non-identifying value instead of failing.
    return null
  }
}

function getBuildStamp() {
  const sha = readGit(['rev-parse', '--short', 'HEAD'])
  const dirty = readGit(['status', '--porcelain', '--untracked-files=no'])
  return {
    commit: sha ? `${sha}${dirty ? '-dirty' : ''}` : 'unknown',
    time: new Date().toISOString(),
  }
}

const buildStamp = getBuildStamp()
const buildStampDefines = {
  __COMMIT_SHA__: JSON.stringify(buildStamp.commit),
  __BUILD_TIME__: JSON.stringify(buildStamp.time),
}

export default defineConfig({
  main: {
    build: {
      outDir: 'build/main',
      lib: {
        entry: 'src/main.ts',
        formats: ['cjs'],
        fileName: () => 'main.js',
      },
      rolldownOptions: {
        external: [
          'better-sqlite3',
          '@parcel/watcher',
        ],
      },
    },
    define: {
      __PROJECT_ROOT__: JSON.stringify(projectRoot),
      ...buildStampDefines,
    },
  },
  renderer: {
    root: '.',
    optimizeDeps: {
      exclude: ['better-sqlite3', '@parcel/watcher', 'fs', 'util']
    },
    define: {
      __PROJECT_ROOT__: JSON.stringify(projectRoot),
      ...buildStampDefines,
    },
    build: {
      outDir: 'build/renderer',
      rolldownOptions: {
        input: {
          index: path.resolve(__dirname, 'index.html'),
        },
        external: [
          'better-sqlite3',
          '@parcel/watcher',
          'fs',
          'util', // we really should be doing this not in the renderer
        ],
      },
    },
    plugins: [
      react(),
      svgr(),
      renderer(),
      {
        name: 'allusion:dev-csp-allow-eval',
        apply: 'serve',
        // better-sqlite3 13 builds its row mapper with the Function constructor.
        // When USE_BACKEND_AS_WORKER is false (dev debugging) the backend runs in
        // the renderer, so the CSP must permit 'unsafe-eval'. Relax it only in
        // dev; packaged builds keep `script-src 'self'` because they always run
        // the backend in a worker.
        transformIndexHtml(html) {
          return html.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'");
        },
      },
      {
        name: 'allusion:recreate-window-on-full-reload',
        apply: 'serve',
        // Editing a store/entity/class (or a worker) has no HMR boundary, so Vite
        // would reload the page in place. With Node integration that reuses the same
        // renderer process, Node's async-hooks state survives the reload, so repeated
        // reloads abort the renderer with "async hook stack has become corrupted" (or
        // a native watcher crash in napi_ref_threadsafe_function). Instead of reloading
        // in place, send a custom event that recreates the window in a fresh process;
        // the Vite dev server and --watch keep running.
        hotUpdate(ctx) {
          const { modules, server } = ctx;
          if (modules.length === 0) {
            return;
          }
          type Module = (typeof modules)[number];
          // Mirrors Vite's propagateUpdate dead-end check: a change forces a full
          // reload when some changed module's importer chain reaches a module with no
          // importers and no HMR accept boundary (i.e. it bubbles to the entry).
          const reachesDeadEnd = (module: Module, seen: Set<Module>): boolean => {
            if (seen.has(module)) return false;
            seen.add(module);
            if (module.isSelfAccepting === undefined || module.isSelfAccepting || module.acceptedHmrExports) {
              return false;
            }
            if (module.importers.size === 0) return true;
            for (const importer of module.importers) {
              if (importer.acceptedHmrDeps.has(module)) continue;
              if (reachesDeadEnd(importer, seen)) return true;
            }
            return false;
          };
          if (modules.some((module) => reachesDeadEnd(module, new Set()))) {
            server.environments.client.hot.send({
              type: 'custom',
              event: 'allusion:recreate-window',
              data: { path: ctx.file },
            });
            return [];
          }
          return modules;
        },
      },
    ],
    resolve: {
      alias: {
        '~resources': path.resolve(__dirname, 'resources/'),
        common: path.resolve(__dirname, 'common/'),
        widgets: path.resolve(__dirname, 'widgets/'),
        resources: path.resolve(__dirname, 'resources/'),
        src: path.resolve(__dirname, 'src/'),
        wasm: path.resolve(__dirname, 'wasm/'),
      },
    },
    worker: {
      rolldownOptions: {
        // Tell Vite to leave these alone inside Web Workers too!
        external: [
          'better-sqlite3', 
          'fs', 
          'util', 
          
          '@parcel/watcher',
        ]
      }
    }
  },
})
