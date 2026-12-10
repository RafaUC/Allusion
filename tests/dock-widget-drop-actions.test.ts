import { LAYOUT_ROOT_CONTAINER_ID, type AnchorHit } from '../widgets/dock/anchors';
import { resolveDropAction, type DockDragInput } from '../widgets/dock/dropActions';
import type { Rect } from '../widgets/dock/geometry';

const RECT: Rect = { left: 0, top: 0, width: 100, height: 100 };

function hit(overrides: Partial<AnchorHit>): AnchorHit {
  return { containerId: 'leaf-a', mode: 'tab', rect: RECT, ...overrides };
}

const panelDrag: DockDragInput = { panelId: 'a' };
const groupDrag: DockDragInput = { panelId: 'a', groupId: 'group-a', groupPanelIds: ['a', 'b'] };

describe('unit', () => {
  describe('dock drop actions', () => {
    it('should float a panel when no anchor is under the cursor', () => {
      expect(resolveDropAction(null, panelDrag)).toEqual({
        type: 'float',
        subject: { kind: 'panel', panelId: 'a' },
      });
    });

    it('should float a group with all its panels', () => {
      expect(resolveDropAction(null, groupDrag)).toEqual({
        type: 'float',
        subject: { kind: 'group', groupId: 'group-a', panelIds: ['a', 'b'] },
      });
    });

    it('should fall back to the dragged panel when a group has no panel list', () => {
      expect(resolveDropAction(null, { panelId: 'a', groupId: 'group-a' })).toEqual({
        type: 'float',
        subject: { kind: 'group', groupId: 'group-a', panelIds: ['a'] },
      });
    });

    it('should dock a panel to the layout edge', () => {
      expect(
        resolveDropAction(
          hit({ containerId: LAYOUT_ROOT_CONTAINER_ID, mode: 'split-left' }),
          panelDrag,
        ),
      ).toEqual({
        type: 'dockToLayoutEdge',
        subject: { kind: 'panel', panelId: 'a' },
        mode: 'split-left',
      });
    });

    it('should dock a group to the layout edge', () => {
      expect(
        resolveDropAction(
          hit({ containerId: LAYOUT_ROOT_CONTAINER_ID, mode: 'split-bottom' }),
          groupDrag,
        ),
      ).toEqual({
        type: 'dockToLayoutEdge',
        subject: { kind: 'group', groupId: 'group-a', panelIds: ['a', 'b'] },
        mode: 'split-bottom',
      });
    });

    it('should merge a group into another group at the insertion slot', () => {
      expect(
        resolveDropAction(hit({ mode: 'tab', groupId: 'group-b', tabIndex: 2 }), groupDrag),
      ).toEqual({
        type: 'mergeGroups',
        sourceGroupId: 'group-a',
        targetGroupId: 'group-b',
        index: 2,
      });
    });

    it('should absorb a non-dragged panel into the dragged group', () => {
      expect(
        resolveDropAction(hit({ mode: 'tab', groupId: 'group-a', panelId: 'c' }), groupDrag),
      ).toEqual({
        type: 'absorbPanelIntoGroup',
        panelId: 'c',
        groupId: 'group-a',
        index: 2,
      });
    });

    it('should move a group onto a split anchor beside a panel', () => {
      expect(
        resolveDropAction(hit({ mode: 'split-right', groupId: 'leaf-c', panelId: 'c' }), groupDrag),
      ).toEqual({
        type: 'moveGroupToPanel',
        groupId: 'group-a',
        panelId: 'c',
        mode: 'split-right',
      });
    });

    it('should ignore a group dropped on its own panel or group strip', () => {
      expect(
        resolveDropAction(hit({ mode: 'split-right', groupId: 'leaf-a', panelId: 'a' }), groupDrag),
      ).toEqual({ type: 'none' });
      expect(
        resolveDropAction(hit({ mode: 'tab', groupId: 'group-a', tabIndex: 1 }), groupDrag),
      ).toEqual({ type: 'none' });
    });

    it('should insert a panel into a tab strip at the resolved slot', () => {
      expect(
        resolveDropAction(hit({ mode: 'tab', groupId: 'group-b', tabIndex: 1 }), panelDrag),
      ).toEqual({ type: 'insertPanelIntoTabs', panelId: 'a', groupId: 'group-b', index: 1 });
    });

    it('should move a panel beside another panel on a split anchor', () => {
      expect(resolveDropAction(hit({ mode: 'split-bottom', panelId: 'c' }), panelDrag)).toEqual({
        type: 'movePanel',
        panelId: 'a',
        targetPanelId: 'c',
        mode: 'split-bottom',
      });
    });

    it('should keep the tab mode when a panel center has no group slot', () => {
      expect(resolveDropAction(hit({ mode: 'tab', panelId: 'c' }), panelDrag)).toEqual({
        type: 'movePanel',
        panelId: 'a',
        targetPanelId: 'c',
        mode: 'tab',
      });
    });

    it('should ignore a strip hit without an insertion slot', () => {
      expect(resolveDropAction(hit({ mode: 'tab', groupId: 'group-b' }), panelDrag)).toEqual({
        type: 'none',
      });
    });
  });
});
