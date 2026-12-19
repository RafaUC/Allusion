import { configure } from 'mobx';
import LayoutStore from '../src/frontend/stores/LayoutStore';
import type RootStore from '../src/frontend/stores/RootStore';

// Mirror the app configuration (`RootStore`): reading an observable outside a
// reaction or action is reported, so accidental untracked reads fail here.
configure({ observableRequiresReaction: true, reactionRequiresObservable: true });

/** Runs `run` while collecting the MobX warnings it prints. */
function captureMobxWarnings(run: () => void): string[] {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    const message = args.map(String).join(' ');
    if (message.includes('[mobx]')) {
      warnings.push(message);
    }
  };
  try {
    run();
  } finally {
    console.warn = original;
  }
  return warnings;
}

describe('LayoutStore boot', () => {
  it('builds the initial layout without untracked observable reads', () => {
    const store = new LayoutStore({} as RootStore);

    // Control: the capture must report a real untracked read, otherwise the
    // assertion below would pass for the wrong reason.
    expect(captureMobxWarnings(() => void store.root.id)).not.toHaveLength(0);

    // Booting serializes the freshly installed graph to keep it as the normal
    // reset target; that read must stay inside the install action.
    expect(captureMobxWarnings(() => new LayoutStore({} as RootStore))).toHaveLength(0);
  });
});
