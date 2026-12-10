import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import MultiSplitPane from '../widgets/MultiSplit/MultiSplitPane';

describe('dock outliner pane', () => {
  it('should retain the toolbar and header attributes without a second title or collapse', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MultiSplitPane,
        {
          id: 'locations',
          title: 'Locations',
          dockMode: true,
          headerProps: { 'aria-label': 'Location controls', className: 'custom-header' },
          headerToolbar: React.createElement('button', { type: 'button' }, 'Add'),
        },
        React.createElement('span', null, 'Panel content'),
      ),
    );

    expect(html).toContain('id="locations"');
    expect(html).toContain('dock-outliner-pane__toolbar custom-header');
    expect(html).toContain('aria-label="Location controls"');
    expect(html).toContain('>Add</button>');
    expect(html).toContain('dock-outliner-pane__body');
    expect(html).toContain('Panel content');
    expect(html).not.toContain('<h2');
    expect(html).not.toContain('class="collapse"');
    expect(html).not.toContain('dockMode');
  });

  it('should retain the legacy header and collapse when dock mode is not used', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MultiSplitPane,
        { id: 'locations', title: 'Locations' },
        React.createElement('span', null, 'Panel content'),
      ),
    );

    expect(html).toContain('<h2>Locations</h2>');
    expect(html).toContain('class="collapse"');
    expect(html).toContain('Panel content');
    expect(html).not.toContain('dock-outliner-pane');
  });
});
