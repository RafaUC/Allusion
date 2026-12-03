import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { IS_DEV } from '../common/process';

// Resolve the application's storage locations before any other module reads them.
//
// Electron derives the default logs directory from the *current* userData the first
// time `app.getPath('logs')` is resolved, and electron-log memoizes that path on its
// first write. The logger used to be imported before the inline userData redirect ran,
// so the logs path locked onto the production profile even in development. Resolving
// both paths here, as the first import of the main process, keeps them consistent and
// makes `<userData>/logs` (the path the Settings screen links to) the source of truth.
let userDataPath = app.getPath('userData');

// Portable installs keep their data next to the executable.
const portablePath = process.env.PORTABLE_EXECUTABLE_DIR as string | undefined;
if (portablePath) {
  userDataPath = path.join(portablePath, 'Allusion');
}

// Development runs against an isolated profile so it never touches real user data.
if (IS_DEV) {
  userDataPath = path.join(app.getPath('appData'), 'AllusionDev');
}

// `app.setPath` throws when the target directory does not exist.
fs.mkdirSync(userDataPath, { recursive: true });
app.setPath('userData', userDataPath);

const logsPath = path.join(userDataPath, 'logs');
fs.mkdirSync(logsPath, { recursive: true });
app.setPath('logs', logsPath);
