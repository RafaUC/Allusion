/// <reference types="jest" />
import path from 'path';
import {
  APP_HOST,
  APP_PROTOCOL,
  getContentType,
  getRendererFilePath,
  isAllowedAppProtocolMethod,
  isAllowedChildWindowUrl,
} from '../src/protocol';

const rendererDir = path.resolve('/app/resources/renderer');

describe('app protocol path resolution', () => {
  it('resolves the renderer index for the host root', () => {
    expect(getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/`, rendererDir)).toBe(
      path.join(rendererDir, 'index.html'),
    );
    expect(getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/index.html`, rendererDir)).toBe(
      path.join(rendererDir, 'index.html'),
    );
  });

  it('resolves nested assets inside the renderer root', () => {
    expect(getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/assets/app.js`, rendererDir)).toBe(
      path.join(rendererDir, 'assets', 'app.js'),
    );
  });

  it('rejects traversal after decoding', () => {
    expect(
      getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/%2e%2e%2fsecret.txt`, rendererDir),
    ).toBeNull();
    expect(
      getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/..%2fsecret.txt`, rendererDir),
    ).toBeNull();
    expect(
      getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/%2e%2e%5csecret.txt`, rendererDir),
    ).toBeNull();
  });

  it('keeps URL-parser-normalized paths inside the renderer root', () => {
    // The URL parser collapses this to /secret.txt before our code sees it.
    // It stays inside the renderer root, so it is not a filesystem escape.
    expect(getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/../secret.txt`, rendererDir)).toBe(
      path.join(rendererDir, 'secret.txt'),
    );
  });

  it('rejects backslash traversal and malformed encodings', () => {
    expect(
      getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/%5c..%5csecret.txt`, rendererDir),
    ).toBeNull();
    expect(
      getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/%2e%2e%5csecret.txt`, rendererDir),
    ).toBeNull();
    expect(getRendererFilePath(`${APP_PROTOCOL}://${APP_HOST}/%ZZ`, rendererDir)).toBeNull();
  });

  it('rejects requests for a different host or protocol', () => {
    expect(getRendererFilePath(`${APP_PROTOCOL}://evil.com/index.html`, rendererDir)).toBeNull();
    expect(getRendererFilePath(`https://${APP_HOST}/index.html`, rendererDir)).toBeNull();
    expect(getRendererFilePath(`file://${APP_HOST}/index.html`, rendererDir)).toBeNull();
  });

  it('rejects malformed URLs', () => {
    expect(getRendererFilePath('not a url', rendererDir)).toBeNull();
  });
});

describe('app protocol requests', () => {
  it('allows GET and rejects other methods', () => {
    expect(isAllowedAppProtocolMethod('GET')).toBe(true);
    expect(isAllowedAppProtocolMethod('get')).toBe(true);
    expect(isAllowedAppProtocolMethod('POST')).toBe(false);
    expect(isAllowedAppProtocolMethod('HEAD')).toBe(false);
  });
});

describe('child window URL allow-list', () => {
  it('allows blank documents and the packaged app protocol', () => {
    expect(isAllowedChildWindowUrl('')).toBe(true);
    expect(isAllowedChildWindowUrl('about:blank')).toBe(true);
    expect(isAllowedChildWindowUrl(`${APP_PROTOCOL}://${APP_HOST}/index.html`)).toBe(true);
  });

  it('allows the configured dev renderer origin only', () => {
    expect(
      isAllowedChildWindowUrl('http://localhost:5173/index.html', 'http://localhost:5173'),
    ).toBe(true);
    expect(isAllowedChildWindowUrl('https://example.com/', 'http://localhost:5173')).toBe(false);
    expect(isAllowedChildWindowUrl('https://example.com/')).toBe(false);
  });

  it('rejects malformed and other-origin URLs', () => {
    expect(isAllowedChildWindowUrl('not a url')).toBe(false);
    expect(isAllowedChildWindowUrl(`${APP_PROTOCOL}://evil.com/index.html`)).toBe(false);
    expect(isAllowedChildWindowUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('app protocol content types', () => {
  it('returns the expected type for known assets and a safe fallback', () => {
    expect(getContentType('index.html')).toBe('text/html');
    expect(getContentType('app.js')).toBe('text/javascript');
    expect(getContentType('styles.CSS')).toBe('text/css');
    expect(getContentType('image.WASM')).toBe('application/wasm');
    expect(getContentType('unknown.bin')).toBe('application/octet-stream');
  });
});
