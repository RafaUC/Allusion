import { expose } from 'comlink';
import BackupScheduler from 'src/backend/backup-scheduler';
import { initializeWorkerLogger } from 'src/logger/logger-worker';

initializeWorkerLogger();

// https://lorefnon.tech/2019/03/24/using-comlink-with-typescript-and-worker-loader/
expose(BackupScheduler, self);
