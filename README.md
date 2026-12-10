<img alt="Allusion" src="./screenshot.jpg"/>

Fork of [Allusion](https://github.com/allusion-app/Allusion/) with:
- Video support.
  - Video and GIF playback options.
- Bulk tagging.
- Implied tag relationships.
  - Automatic inheritance of implied tags.
  - Fully compatible with advanced search.
- Extra Properties.
  - Allows you to define extra properties for files.
  - Sort files by their extra property values.
  - Use those extra properties in advanced searches.
- Quality of life improvements.
  - Refresh hotkey.
  - Fixed weird behavior in the tags tree when dragging/dropping or expanding items.
  - Versatile tag selection in the tags tree using and combining modifier keys.
    - Hold Alt to select whole tag collections (a tag and its sub-tags); otherwise, only select visible tags.
    - Hold Command/Control to enable additive/subtractive selection.
    - Hold Shift to enable selecting multiple items in range.
  - Improved thumbnail updates when files change.
  - Retry thumbnail generation when it takes too long.
  - Tag editor can be moved to the side in the main gallery.
  - Find tags using the contextual menu in the tag editor.
  - Adjustable padding for thumbnails in the gallery.
  - Multiple optimizations and bug fixes.
  - And more, see the changelogs in the releases page for more details.
        
Thanks to the developers and the community for your hard work! ❤️

---

Allusion is a tool built for artists, aimed to help you organize your **Visual Library** – A single place that contains your entire collection of references, inspiration and any other kinds of images.

[Read more about Allusion →](https://allusion-app.github.io/)

## Installation


Find the latest version of Allusion on the [Releases](https://github.com/RafaUC/Allusion/releases) page.


## Development

### Quick Start

You need to have [NodeJS](https://nodejs.org/en/download/) and [pnpm](https://pnpm.io/installation) installed.
Then run the following commands to get started:

1. Run `pnpm install` to install or update all necessary dependencies.
2. Run `pnpm dev` to start the electron-vite dev server and launch the application. Main and preload changes rebuild and restart Electron automatically because the dev script uses `electron-vite dev --watch`.

### Development Workflow

`pnpm dev` runs with `electron-vite dev --watch`, but reload behavior depends on what you changed:

- **Renderer/UI** (components, styles): hot-reload in place.
- **Anything else** (stores, entities, classes, `*.worker.ts`, `src/backend/*`): Vite cannot hot-swap these, so a save recreates the renderer window in a fresh process. UI state resets, but the Vite dev server keeps running. In development `Ctrl+R` (**View → Reload**) does the same recreate; `F5` (**View → Refresh**) is the normal in-place reload.
- **Main/preload** (`src/main.ts`, preload): rebuild and restart Electron automatically.

Run `pnpm typecheck` in a separate terminal alongside `pnpm dev` to continuously check TypeScript errors without emitting files. The watcher preserves previous output as files change.

### Application Logs

During development the terminal is reserved for build output, so application logs from the main, renderer and worker processes are written to the development profile log file instead. Follow them in a second terminal with:

```bash
pnpm logs
```

The script resolves the log path for Windows, macOS and Linux, prints the latest lines and keeps following the file as it grows, including log rotation. Pass a different file with `pnpm logs -- <path>`, or open the folder from **Settings → Advanced → Logging → logs directory**.

If you want the application logs echoed to the dev terminal again, set `ALLUSION_TERMINAL_LOGS=1` when starting the app (`$env:ALLUSION_TERMINAL_LOGS = '1'; pnpm dev` in PowerShell).

### Release Build

An installable executable can be built using `pnpm package` for your platform in the `/dist` folder. The building is performed using the [electron-builder](https://www.electron.build/) package, and is configured by a section in the `package.json` file.

### Common Commands

- `pnpm install` — install or update all dependencies.
- `pnpm dev` — start the electron-vite dev server and launch the application.
- `pnpm typecheck` — watch for TypeScript errors without emitting files.
- `pnpm logs` — show and follow the application logs in the terminal.
- `pnpm test` — run the Jest test suite.
- `pnpm lint` — run ESLint with `--fix` over `src/**` and `widgets/**`.
- `pnpm build` — clean previous output and compile the application into `/build`.
- `pnpm preview` — launch the compiled application from `/build` without packaging.
- `pnpm package` — build and create an installable package for the current platform in `/dist`.

## Further Information

The original repo had a [wiki] with documentation (https://github.com/allusion-app/Allusion/wiki).
