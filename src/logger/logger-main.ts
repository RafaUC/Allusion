import { ipcMain, WebContents } from 'electron';
import log from 'electron-log/main';
import crypto from 'crypto';
import { IS_DEV } from '../../common/process';
import { LoggerConfig } from './logger-utils';

const pathRegex =
  /([a-zA-Z]:\\[^:<>"|?*]+)|(\/(?:Users|home|app|var|tmp|desktop|documents)[^:<>"|?*]+)|(\/[^:<>"|?*\s]+\/[^:<>"|?*\s]+)/g;

const logLevels = ['log', 'info', 'warn', 'error', 'debug'] as const;
type LogLevel = (typeof logLevels)[number];

// Echoing logs to the terminal is opt-in during development so Vite's build output
// stays readable. Packaged builds keep the previous behaviour (usually no TTY anyway).
const TERMINAL_LOGS_ENABLED = process.env.ALLUSION_TERMINAL_LOGS === '1' || !IS_DEV;

function isLogLevel(value: unknown): value is LogLevel {
  return logLevels.some((level) => level === value);
}

// Use static calls so a renderer cannot select an arbitrary log method.
function writeLog(level: LogLevel, args: any[]) {
  switch (level) {
    case 'log':
    case 'info':
      log.info(...args);
      break;
    case 'warn':
      log.warn(...args);
      break;
    case 'error':
      log.error(...args);
      break;
    case 'debug':
      log.debug(...args);
      break;
  }
}

// Default production configuration fallback state
let loggerConfig: LoggerConfig = {
  loggerConsoleEnabled: IS_DEV,
  loggerPrivacyActive: false,
  obfuscateKeys: ['name', 'directory', 'path', 'user'],
};

// Keep the file transport and the terminal echo independent: the Settings toggle
// controls application logging, while the terminal transport is opt-in in development.
function applyTransportLevels() {
  const loggingEnabled = loggerConfig.loggerConsoleEnabled;
  log.transports.file.level = loggingEnabled ? 'debug' : false;
  log.transports.console.level = loggingEnabled && TERMINAL_LOGS_ENABLED ? 'debug' : false;
}

// Initialize logger to be available in renderer
log.initialize();
log.transports.file.maxSize = 1024 * 1024 * 2;
applyTransportLevels();
log.info('Main process: Logger initialized');

// Internal placeholder for the external persistence subscriber callback
let configChangeCallback: ((config: LoggerConfig) => void) | null = null;

// Generates a stable, short, deterministic hash for a single word.
function hashWord(word: string) {
  if (!word || word.length <= 2) {
    return word;
  }
  return crypto.createHash('sha256').update(word).digest('hex').substring(0, 6);
}

/**
 * Obfuscator that secures strings while preserving special characters.
 * Keeps spaces, backslashes, dots, and punctuation exactly as they are.
 */
function secureHash(value: unknown, label = 'DATA'): unknown | string {
  if (typeof value !== 'string') {
    return value;
  }

  let textToProcess = value;
  let detectedExtension = '';

  // Scan for a standard file extension at the very end of the string (e.g., ".sqlite")
  // This matches a dot followed by 2 to 6 alphanumeric characters at the end of the line
  const extensionMatch = value.match(/\.([a-zA-Z0-9]{2,6})$/);
  if (extensionMatch) {
    detectedExtension = extensionMatch[0];
    // Remove the extension temporarily so it doesn't get obfuscated inside the loop
    textToProcess = value.substring(0, value.length - detectedExtension.length);
  }
  // Split the remaining text keeping delimiters
  const tokens = textToProcess.match(/(\w+|[^\w]+)/g);
  if (!tokens) {
    return value;
  }
  const processedTokens = tokens.map((token) => {
    if (/^\w+$/.test(token)) {
      return hashWord(token); // Returns the clean 6-character hex string
    }
    return token; // Keeps slashes, dots, and spaces intact
  });
  const unifiedContent = processedTokens.join('');
  return `HIDDEN_${label}_'${unifiedContent}${detectedExtension}'`;
}

/**
 * Recursively traverses objects to apply privacy filters on predefined target keys.
 * Operates on deep objects safely after circular references have been stripped out.
 */
function applyPrivacyFilter(obj: any): any {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => applyPrivacyFilter(item));
  }

  const sanitized: Record<string, any> = {};

  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      // if explicit ofuscated key
      if (loggerConfig.obfuscateKeys.includes(key) && typeof obj[key] === 'string') {
        sanitized[key] = secureHash(obj[key], key.toUpperCase());
      } else if (typeof obj[key] === 'string' && loggerConfig.loggerPrivacyActive) {
        // ofuscate paths
        if (pathRegex.test(obj[key])) {
          sanitized[key] = obj[key].replace(pathRegex, (match: string) =>
            String(secureHash(match, 'PATH')),
          );
        } else {
          sanitized[key] = obj[key];
        }
      } else {
        sanitized[key] = applyPrivacyFilter(obj[key]);
      }
    }
  }
  return sanitized;
}

// IPC handler to dynamically alter logging configurations at runtime
ipcMain.handle('update-logger-config', (event, newConfig: Partial<LoggerConfig>) => {
  loggerConfig = { ...loggerConfig, ...newConfig };
  applyTransportLevels();
  if (configChangeCallback) {
    configChangeCallback(loggerConfig);
  }
  return { success: true, currentConfig: loggerConfig };
});

// IPC channel receiving sanitized logs from the Renderer process
ipcMain.on(
  'renderer-log-message',
  (event, payload: { level?: unknown; args?: unknown } | undefined) => {
    if (!payload || !isLogLevel(payload.level) || !Array.isArray(payload.args)) {
      return;
    }

    const safeArgs = payload.args.map((arg) => {
      // Check if the arg is string and contains a path-like pattern, then obfuscate it if privacy is active
      if (typeof arg === 'string') {
        if (loggerConfig.loggerPrivacyActive && pathRegex.test(arg)) {
          return arg.replace(pathRegex, (match: string) => String(secureHash(match, 'PATH')));
        }
        return arg; // return the original string if no path-like pattern is found
      }
      // If it's a configuration or response object, recursively inspect its private keys
      return loggerConfig.loggerPrivacyActive ? applyPrivacyFilter(arg) : arg;
    });
    writeLog(payload.level, safeArgs);
  },
);

// Monkey-patch and intercept the Main process native console functions.
// The electron-log console transport performs the terminal echo (and decides
// whether it is enabled), so calling the native console here would print twice.
logLevels.forEach((level) => {
  console[level] = (...args: any[]) => {
    if (!loggerConfig.loggerConsoleEnabled) {
      return;
    }
    // Process privacy filters and persist through the configured transports
    const safeArgs = args.map((arg) =>
      loggerConfig.loggerPrivacyActive ? applyPrivacyFilter(arg) : arg,
    );
    writeLog(level, safeArgs);
  };
});

export class MainLoggerController {
  /**
   * Notifies the Renderer process of updated or newly loaded logger preferences.
   */
  static setLoggerConfig(wc: WebContents, config: Partial<LoggerConfig>) {
    console.log('Recovered / Set Main Logger options:', config);
    loggerConfig = { ...loggerConfig, ...config };
    // Keep live electron-log transport streams synchronized immediately
    applyTransportLevels();
    if (!wc.isDestroyed()) {
      wc.send('update-logger-config', config);
    }
  }

  /**
   * Subscribes a external listener callback to act when the configuration changes.
   * Use this to hook your application's writeJSON / updatePreferences systems.
   */
  static onLoggerConfigChange(callback: (config: LoggerConfig) => void) {
    configChangeCallback = callback;
  }
}
