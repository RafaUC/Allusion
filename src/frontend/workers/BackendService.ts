import { proxy, Remote, wrap } from 'comlink';
import Backend from 'src/backend/backend';
import { ProtocolInitOptions, WriteRefusal } from 'src/backend/writeProtocol';
import { RendererLoggerController } from 'src/logger/logger-renderer';

export class BackendService {
  worker!: Remote<Backend>;
  workerInstance?: Worker;
  private initialized = false;

  async init(
    dbPath: string,
    jsonToImport: string | undefined,
    notifyChange: () => void,
    restoreEmpty: () => Promise<void>,
    protocol?: ProtocolInitOptions,
    onWriteRefused?: (refusal: WriteRefusal) => void,
  ): Promise<Remote<Backend> | undefined> {
    if (this.initialized) {
      console.warn('BackendService: Already initialized');
      return this.worker;
    }

    console.log('BackendService: Creating worker...');

    // Relative, literal path so Vite can bundle this worker for both dev and build.
    // Absolute `/src/...` URLs only resolve against the dev server.
    const worker = new Worker(new URL('./Backend.worker.ts', import.meta.url), {
      type: 'module',
    });
    const WorkerClass = wrap<typeof Backend>(worker);

    this.worker = await new WorkerClass();
    this.workerInstance = worker;

    RendererLoggerController.registerWorker(worker, 'Backend');

    console.log('BackendService: Initializing worker backend...');
    await this.worker.init(
      dbPath,
      jsonToImport,
      proxy(notifyChange),
      proxy(restoreEmpty),
      'default',
      protocol,
      onWriteRefused ? proxy(onWriteRefused) : undefined,
    );

    this.initialized = true;
    console.log('BackendService: Ready!');

    return this.worker;
  }
}
