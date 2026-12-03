#!/usr/bin/env node
// Follow the Allusion development log, the same file the Settings screen links to.
//
// Usage:
//   pnpm logs          # follow <appData>/AllusionDev/logs/main.log
//   pnpm logs -- <path>  # follow a specific file
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const INITIAL_LINES = 40;
const POLL_INTERVAL_MS = 500;

function defaultLogFile() {
  const home = os.homedir();
  let appData;
  if (process.platform === 'win32') {
    appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  } else if (process.platform === 'darwin') {
    appData = path.join(home, 'Library', 'Application Support');
  } else {
    appData = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  }
  // src/app-paths.ts redirects the development profile to <appData>/AllusionDev.
  return path.join(appData, 'AllusionDev', 'logs', 'main.log');
}

const cliArgs = process.argv.slice(2);
if (cliArgs[0] === '--') {
  cliArgs.shift(); // pnpm forwards the separator literally
}
const file = path.resolve(cliArgs[0] || defaultLogFile());
let position = 0;
let reading = false;

function readRange(start, end) {
  return new Promise((resolve, reject) => {
    if (end <= start) {
      resolve('');
      return;
    }
    const chunks = [];
    fs.createReadStream(file, { start, end: end - 1 })
      .on('data', (chunk) => chunks.push(chunk))
      .on('error', reject)
      .on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

async function printInitialTail() {
  try {
    const size = fs.statSync(file).size;
    const text = await readRange(0, size);
    position = size;
    const tail = text.split(/\r?\n/).slice(-INITIAL_LINES).join('\n');
    if (tail.trim().length > 0) {
      process.stdout.write(`${tail}\n`);
    }
  } catch {
    // The file does not exist yet; the poll below will pick it up once it is created.
  }
}

async function sync() {
  if (reading) {
    return;
  }
  reading = true;
  try {
    let size;
    try {
      size = fs.statSync(file).size;
    } catch {
      return;
    }
    if (size < position) {
      position = 0; // Rotated or truncated.
    }
    if (size === position) {
      return;
    }
    const chunk = await readRange(position, size);
    position = size;
    process.stdout.write(chunk);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`logs: ${message}\n`);
  } finally {
    reading = false;
  }
}

process.stdout.write(`Following ${file}\nPress Ctrl+C to stop.\n\n`);
await printInitialTail();
setInterval(sync, POLL_INTERVAL_MS);
