import { proxy } from 'comlink';

import type Backend from '../../backend/backend';
import type { ProtocolStateSnapshot } from '../../backend/writeProtocol';
import { RendererMessenger } from 'src/ipc/renderer';
import type { ProtocolTransport } from './ProtocolService';

const LOG_SCOPE = '[BackendProtocolTransport]';

type ProtocolBackend = Pick<
  Backend,
  | 'getProtocolSnapshot'
  | 'claimProtocolGrant'
  | 'requestProtocolIntent'
  | 'clearProtocolIntent'
  | 'grantProtocolWrite'
  | 'denyProtocolGrant'
  | 'releaseProtocolGrant'
  | 'reclaimProtocolGrant'
  | 'subscribeProtocolSnapshot'
  | 'unsubscribeProtocolSnapshot'
>;

function subscribeToSnapshots(
  backend: ProtocolBackend,
  listener: (snapshot: ProtocolStateSnapshot) => void,
): () => void {
  let disposed = false;
  let listenerId: number | undefined;

  const unsubscribe = (): void => {
    if (listenerId === undefined) {
      return;
    }
    const id = listenerId;
    listenerId = undefined;
    void Promise.resolve(backend.unsubscribeProtocolSnapshot(id)).catch((error) => {
      console.error(`${LOG_SCOPE} unsubscribe:failed`, error);
    });
  };

  // The listener crosses the Comlink worker boundary, so it must be proxied.
  const remoteListener = proxy((snapshot: ProtocolStateSnapshot) => {
    if (!disposed) {
      listener(snapshot);
    }
  });

  void Promise.resolve(backend.subscribeProtocolSnapshot(remoteListener)).then(
    (id) => {
      listenerId = id;
      if (disposed) {
        unsubscribe();
      }
    },
    (error) => {
      console.error(`${LOG_SCOPE} subscribe:failed`, error);
    },
  );

  return () => {
    disposed = true;
    unsubscribe();
  };
}

/** Adapts the backend protocol methods to the renderer protocol transport. */
export function createBackendProtocolTransport(backend: ProtocolBackend): ProtocolTransport {
  return {
    getSnapshot: () => backend.getProtocolSnapshot(),
    claimGrant: async () => {
      await backend.claimProtocolGrant();
    },
    requestGrantIntent: async () => {
      await backend.requestProtocolIntent();
    },
    clearGrantIntent: async () => {
      await backend.clearProtocolIntent();
    },
    grantWriteAccess: async (toOwner) => {
      await backend.grantProtocolWrite(toOwner);
    },
    denyGrant: async (reason) => {
      await backend.denyProtocolGrant(reason);
    },
    releaseGrant: async () => {
      await backend.releaseProtocolGrant();
    },
    reclaimGrant: async () => {
      await backend.reclaimProtocolGrant();
    },
    onSnapshot: (listener) => subscribeToSnapshots(backend, listener),
    reloadWindow: () => RendererMessenger.reload(),
  };
}
