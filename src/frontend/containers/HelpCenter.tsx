/* eslint-disable react/no-unescaped-entities */
import { observer } from 'mobx-react-lite';
import React, { memo, useCallback, useRef, useState } from 'react';

import { chromeExtensionUrl, firefoxExtensionUrl } from 'common/config';
import { clamp } from 'common/core';
import Logo_About from 'resources/images/helpcenter/logo-about-helpcenter-dark.jpg';
import { Button, ButtonGroup, IconSet, Split } from 'widgets';
import { ToolbarButton } from 'widgets/toolbar';
import ExternalLink from '../components/ExternalLink';
import PopupWindow from '../components/PopupWindow';
import { useStore } from '../contexts/StoreContext';

const HelpCenter = observer(() => {
  const { uiStore } = useStore();

  if (!uiStore.isHelpCenterOpen) {
    return null;
  }
  return (
    <PopupWindow
      onClose={uiStore.closeHelpCenter}
      windowName="help-center"
      closeOnEscape
      additionalCloseKey={uiStore.hotkeyMap.toggleHelpCenter}
    >
      <Documentation
        id="help-center"
        overviewId="help-center-overview"
        className={`${uiStore.theme} scrollbar-classic`}
        initPages={PAGE_DATA}
      />
    </PopupWindow>
  );
});

export default HelpCenter;

interface IDocumentation {
  id?: string;
  overviewId: string;
  className?: string;
  initPages: () => IPageData[];
}

const Documentation = ({ id, overviewId, className, initPages }: IDocumentation) => {
  const [pageIndex, setPageIndex] = useState(0);
  const pages = useRef(initPages()).current;

  const [isIndexOpen, setIndexIsOpen] = useState(true);
  const [splitPoint, setSplitPoint] = useState(224); // 14rem
  const handleMove = useCallback(
    (x: number, width: number) => {
      const minWidth = 224;
      if (isIndexOpen) {
        const w = clamp(x, minWidth, width * 0.75);
        setSplitPoint(w);

        if (x < minWidth * 0.75) {
          setIndexIsOpen(false);
        }
      } else if (x >= minWidth) {
        setIndexIsOpen(true);
      }
    },
    [isIndexOpen],
  );

  return (
    <div id={id} className={className}>
      <Split
        primary={<Overview id={overviewId} pages={pages} openPage={setPageIndex} />}
        secondary={
          <Page
            toolbar={
              <PageToolbar
                isIndexOpen={isIndexOpen}
                toggleIndex={setIndexIsOpen}
                controls={overviewId}
              />
            }
            pages={pages}
            openPage={setPageIndex}
            pageIndex={pageIndex}
          />
        }
        axis="vertical"
        align="left"
        splitPoint={splitPoint}
        isExpanded={isIndexOpen}
        onMove={handleMove}
      />
    </div>
  );
};

interface IOverview {
  id: string;
  pages: IPageData[];
  openPage: (page: number) => void;
}

const getSectionId = (title: string) => title.toLowerCase().replaceAll(' ', '-');

const Overview = memo(function Overview({ id, pages, openPage }: IOverview) {
  const handleSectionClick = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>, pageIndex: number, sectionTitle: string) => {
      // Fragment links in the popup document would trigger a full navigation on
      // about:blank, which fires beforeunload and closes the Help Center.
      event.preventDefault();
      const ownerDocument = event.currentTarget.ownerDocument;
      const sectionId = getSectionId(sectionTitle);
      openPage(pageIndex);
      const ownerWindow = ownerDocument.defaultView;
      ownerWindow?.setTimeout(() => {
        ownerDocument.getElementById(sectionId)?.scrollIntoView({ block: 'start' });
      }, 0);
    },
    [openPage],
  );

  return (
    <nav id={id} className="doc-overview">
      {pages.map((page, pageIndex) => (
        <details open key={page.title}>
          <summary>
            {page.icon}
            {page.title}
          </summary>
          {page.sections.map((section) => (
            <a
              key={section.title}
              href={`#${getSectionId(section.title)}`}
              onClick={(event) => handleSectionClick(event, pageIndex, section.title)}
            >
              {section.title}
            </a>
          ))}
        </details>
      ))}
    </nav>
  );
});

interface IPage {
  toolbar: React.ReactNode;
  pages: IPageData[];
  pageIndex: number;
  openPage: (page: number) => void;
}

const Page = (props: IPage) => {
  const { toolbar, pages, pageIndex, openPage } = props;

  const buttons = [];
  if (pageIndex > 0) {
    const previousPage = () => openPage(pageIndex - 1);
    buttons.push(
      <Button key="previous" styling="outlined" onClick={previousPage} text="Previous" />,
    );
  }
  if (pageIndex < pages.length - 1) {
    const nextPage = () => openPage(pageIndex + 1);
    buttons.push(<Button key="next" styling="outlined" onClick={nextPage} text="Next" />);
  }

  return (
    <div className="doc-page">
      {toolbar}
      <article className="doc-page-content">
        {pages[pageIndex].sections.map((section) => (
          <section id={getSectionId(section.title)} key={section.title}>
            <h2>{section.title}</h2>
            {section.content}
          </section>
        ))}
        <ButtonGroup>{buttons}</ButtonGroup>
      </article>
    </div>
  );
};

interface IPageToolbar {
  isIndexOpen: boolean;
  toggleIndex: React.Dispatch<React.SetStateAction<boolean>>;
  controls: string;
}

const PageToolbar = ({ isIndexOpen, toggleIndex, controls }: IPageToolbar) => {
  return (
    <div role="toolbar" className="doc-page-toolbar" data-compact>
      <ToolbarButton
        text="Toggle Index"
        icon={isIndexOpen ? IconSet.DOUBLE_CARET : IconSet.MENU_HAMBURGER}
        pressed={isIndexOpen}
        controls={controls}
        onClick={() => toggleIndex((value) => !value)}
        tabIndex={0}
      />
    </div>
  );
};

interface IPageData {
  title: string;
  icon: React.ReactNode;
  sections: { title: string; content: React.ReactNode }[];
}

const PAGE_DATA: () => IPageData[] = () => [
  {
    title: 'About Allusion',
    icon: IconSet.LOGO,
    sections: [
      {
        title: 'What is Allusion',
        content: (
          <>
            <img className="centered" src={Logo_About} alt="Logo" />
            <p>
              <strong>
                Allusion is a tool designed to help artists organize their visual library. It is
                very common for creative people to use reference images throughout their projects.
              </strong>
            </p>
            <p>
              Finding such images has become relatively easy through the use of internet technology.
              Managing such images on the other hand, has remained a challenge. Clearly, it is not
              the amount of images that we can store, but a question of what we can effectively
              access, that matters. If only a handful of images were relevant to us, it would be
              easy to keep them in mind, but many artists are interested in creating their own
              curated library, and in such, it becomes increasingly difficult to remember where
              images were. Again, Allusion was created to help artists organize their visual
              library. To learn more about how Allusion works, please read on.
            </p>
          </>
        ),
      },
    ],
  },
  {
    title: 'Interface and Panels',
    icon: IconSet.CHROME_RESTORE,
    sections: [
      {
        title: 'Workspace Overview',
        content: (
          <>
            <p>
              The main window is a flexible workspace built from panels around the Content area,
              where your images are shown. The Content area is always present and cannot be closed,
              hidden, collapsed, or moved into another window. Every other panel (Locations, Tags,
              Saved Searches, Groups, Inspector, Tag Summary, File Tags Editor, Extra File
              Properties Editor and File Info) can be shown when needed, moved around, grouped into
              tabs, collapsed, or opened in its own floating window.
            </p>
            <p>
              In the default arrangement, Locations, Tags and Saved Searches are on the left side of
              the window, Groups sits in its own column between the Content area and the right-side
              panels, and the Content area is in the center. Inspector, Tag Summary, File Tags
              Editor, Extra File Properties Editor and File Info share one collapsible section on
              the right that starts hidden; restore it with the Inspector button or shortcut.
            </p>
            <p>
              Allusion remembers your layout between sessions, including panel positions and sizes,
              tab groups, collapsed panels, floating window positions, and the arrangement of the
              toolbar.
            </p>
          </>
        ),
      },
      {
        title: 'Showing and Hiding Panels',
        content: (
          <>
            <p>
              Each panel has a toggle button in the toolbar with the panel's icon. The button is
              highlighted while that panel is open and visible, whether the panel is attached to the
              main window or shown in a floating window. Buttons for panels inside a collapsed or
              hidden section appear unchecked as if closed. Click a panel button to show or hide the
              panel; if its section is collapsed or hidden, the click restores the section first to
              reveal it, and a second click closes that panel.
            </p>
            <p>
              You can also open or close any panel from the More menu (three dots) by expanding
              &quot;Panels&quot; and choosing it from the list. This works even when the panel has
              no toolbar button.
            </p>
            <p>
              You can also close a panel with the close (X) button in its tab bar. When you reopen
              it, it returns to where it was closed. While the Inspector is docked in its own
              section, its toolbar button and shortcut (<code>2</code>) hide and restore that
              section instead of closing the panel; when the Inspector is floating, the same
              controls open and close its window.
            </p>
            <p>
              Press <code>1</code> to hide every panel and leave only the Content area. Press{' '}
              <code>1</code> again to restore the exact arrangement you had before.
            </p>
            <p>
              The full-size image view (opened with "View at Full Size" in the image context menu,
              or by pressing <code>Enter</code>) uses its own layout. By default it shows the
              Content area, the hidden right-side panel section, and a compact toolbar with a Back
              button and the panel buttons. Panels you open there are remembered separately, and
              leaving the full-size view restores your normal layout.
            </p>
          </>
        ),
      },
      {
        title: 'Arranging Panels',
        content: (
          <>
            <p>Drag the divider between two panels to resize them.</p>
            <p>
              To move a panel, drag it by its title tab and drop it where you want it. While you
              drag, a preview highlights the area that will receive the panel. Depending on where
              you drop it, a panel can be placed:
            </p>
            <ul>
              <li>
                Near the left, right, top, or bottom edge of another panel, to place it beside that
                panel.
              </li>
              <li>
                On the body of another panel other than the Content area, or between tabs in a tab
                bar, to combine it with that panel as a tab.
              </li>
              <li>
                Along an outer edge of the main window, to attach it along that side of the entire
                workspace.
              </li>
              <li>
                Over the middle of the Content area or outside the main window, to detach it into
                its own floating window.
              </li>
              <li>Over another floating window, to add it to that window's tabs.</li>
            </ul>
            <p>
              Pressing <code>Escape</code> while dragging cancels the move and leaves the layout
              unchanged.
            </p>
            <p>
              Panels placed together share a tab bar. Click a tab to switch to that panel. Drag a
              tab to reorder it or move only that panel. To move a whole tab group at once, drag the
              empty space of its tab bar. Each tab has its own close button, and a tab bar with more
              tabs than fit shows left and right scroll buttons.
            </p>
          </>
        ),
      },
      {
        title: 'Collapsing Panels',
        content: (
          <>
            <p>
              When you hover over a panel or the area around it, small arrow buttons appear in its
              header and near the top-right corner of the area it belongs to. Hovering over a
              collapse button highlights the panel or group of panels it will affect.
            </p>
            <p>
              Click a collapse button to shrink that panel or group toward its nearest edge, leaving
              a thin bar or rail and giving the freed space to neighboring panels. Click the arrow
              again to expand it back to its previous size.
            </p>
            <p>
              Collapsed panels stay open and keep their contents and position; they simply take up
              less space. A side section that contains several panels can be collapsed as a whole,
              in addition to collapsing its individual panels. The Content area cannot be collapsed.
            </p>
            <p>
              The Inspector toolbar button and shortcut (<code>2</code>) hide or restore the docked
              section containing the Inspector when it is in its own split beside the Content area.
              If that split also contains the Content area (or is the root split), the button falls
              back to closing the panel. The close (X) button on the panel tab always closes the
              panel normally. While the section is hidden, the toolbar buttons of the panels inside
              it appear unchecked; clicking one of those buttons restores the section to reveal that
              panel instead of closing it.
            </p>
          </>
        ),
      },
      {
        title: 'Floating Panels',
        content: (
          <>
            <p>
              Any panel other than the Content area can be detached into its own floating window. To
              do this, drag the panel out of the main window, drop it over the middle of the Content
              area, or drag a whole tab group out together. A floating window keeps the same tab bar
              and panel contents as a panel in the main window.
            </p>
            <p>
              Drag a floating window by its header to move it, and drag any of its edges or corners
              to resize it.
            </p>
            <p>Floating windows work together with the main window:</p>
            <ul>
              <li>Drag a tab onto another floating window to group it there.</li>
              <li>
                Drag a tab/group from a floating window onto the desktop to split it into its own
                new floating window.
              </li>
              <li>
                Drag a floating window by its header/tab bar onto another floating window to combine
                all of its tabs into that window.
              </li>
              <li>
                Drag a floating window's header/tabs or one of its tabs over the main window and
                release it where the preview highlights, to attach it back to the workspace.
              </li>
              <li>
                Drag a panel from the main window onto a floating window to add it to that window's
                tabs.
              </li>
            </ul>
            <p>
              Hover over a floating window's header to reveal its collapse and close controls.
              Collapsing shrinks the window into its header bar; click the arrow again to expand it.
              The close button on a tab closes just that panel, while the close button at the right
              end of the header closes the entire floating window. Reopening a panel that was closed
              while floating brings it back in a floating window at its previous position.
            </p>
            <p>
              Pressing <code>Escape</code> while moving, resizing, or dragging a floating window
              cancels the action and restores its original position.
            </p>
          </>
        ),
      },
      {
        title: 'Toolbar and Layout',
        content: (
          <>
            <p>
              The toolbar can be customized to keep the controls you use most. To show or hide
              toolbar items, go to Settings &gt; Appearance &gt; Toolbar Items. The More menu itself
              always remains visible.
            </p>
            <p>
              To open or close panels, open the More menu (three dots) and expand
              &quot;Panels&quot;. This lets you manage panels from a single menu instead of keeping
              a button for every panel in the toolbar.
            </p>
            <p>
              To rearrange the toolbar, open the More menu and choose "Rearrange toolbar". Drag
              items and separators to new positions, click "Add separator" to insert a new
              separator, or click the X on a separator to remove it. Click "Done" to finish;{' '}
              <code>Escape</code> also leaves rearranging mode.
            </p>
            <p>
              To start over, go to Settings &gt; Appearance &gt; Layout and click "Reset layout and
              toolbar". This restores the default panel arrangement and panel visibility, closes
              floating panels, and restores the default toolbar order and toolbar items.
            </p>
          </>
        ),
      },
      {
        title: 'Workspace Shortcuts',
        content: (
          <>
            <p>
              These default shortcuts cover panels and workspace views. You can change any of them
              in Settings &gt; Keyboard Shortcuts.
            </p>
            <ul>
              <li>
                <code>1</code>: Hide all panels and show only the Content area; press again to
                restore the previous layout.
              </li>
              <li>
                <code>2</code>: Show the Inspector panel, or collapse and expand its docked section;
                when the Inspector is floating, open or close its window.
              </li>
              <li>
                <code>3</code>: Open the File Tags Editor and focus the tag input; press again while
                typing in the tag input to close it.
              </li>
              <li>
                <code>4</code>: Open the properties editor for the selected tag.
              </li>
              <li>
                <code>5</code>: Show or hide the Extra File Properties Editor panel.
              </li>
              <li>
                <code>6</code>: Show or hide the File Info panel.
              </li>
              <li>
                <code>7</code>: Open the Tag Palettes manager.
              </li>
              <li>
                <code>Enter</code>: Switch to or from the full-size image view.
              </li>
            </ul>
          </>
        ),
      },
    ],
  },
  {
    title: 'Library Setup',
    icon: IconSet.META_INFO,
    sections: [
      {
        title: 'Getting Started',
        content: (
          <>
            <p>
              Library setup refers to the process of getting your images into Allusion, so that they
              are available to be managed and viewed. Rather than manually importing images from
              your filesystem, Allusion focuses on linked folders, which we refer to as{' '}
              <b>Locations</b>. Read on to find out about how to add images to your Allusion
              library.
            </p>
          </>
        ),
      },
      {
        title: 'Locations',
        content: (
          <>
            <p>
              In Allusion, the primary way of adding images to your library is the use of
              "Locations". A location in this context is a link to a folder on your computer. This
              means that all images in that folder as well as any subfolders will be automatically
              loaded once it is added to your list of locations.
              <br />
              The benefit of this system is that you can have full control over where your data is
              stored, while not having to tediously import images manually from various places. To
              add more images, simply place them into the linked folder, and they will automatically
              show up in Allusion.
              <br />
              However, removing images from a linked folder will not automatically remove them from
              Allusion in order to prevent you from losing the tags you assigned to them when you
              accidentially remove your images, or move them elsewhere. To confirm to Allusion the
              files were deleted intentionally, you can select those images in the "Missing images"
              view and pressing the delete button in the toolbar. Otherwise, you can simply place
              the images back to their original path so that Allusion will automatically detect them
              again.
              <br />
              You are free to rename your images, and to move them to a different folder, as long as
              they remain within the same location. Allusion will automatically detect those changes
              upon you restarting the application.
            </p>
            <p>
              To add a new location, open the Locations panel and hover with your mouse over the
              location's header. You will see a small plus icon to the right. Once you click the
              icon, go ahead and browse the folder that contains images. Confirm your selection and
              select your location preferences in the following popup. You have the option to
              exclude subfolders during this process. Excluding subfolders later is also possible
              but keep in mind that Allusion does not store tag data for excluded folders. Any
              existing tag data will be removed when you choose to exclude a subfolder. Once you
              confirm, your images will show up in the content area.
            </p>
            <p>
              To remove a location, open the Locations panel and right-click on a location. A
              context menu will open with the option to remove your location. You have to confirm
              this action. Please be aware that removing a location will delete all tagging
              information that may have been attached to images of that location. The images
              themselves on your filesystem however, will of course remain.
            </p>
          </>
        ),
      },
      {
        title: 'Drag & Drop',
        content: (
          <>
            <p>
              Another way of quickly importing images is by dragging them into your list of
              locations in the the application window. You can drag them from your file explorer,
              but also from any other sources like a web browser. When dropping those images, they
              will be copied in into the (sub)folder you chose.
            </p>
          </>
        ),
      },
      {
        title: 'Browser Extension',
        content: (
          <>
            <p>
              A browser extension for FireFox and Chromium-based browsers such as Google Chrome and
              Edge is available. It allows you to import images into Allusion directly from your web
              browser and immediately tag them as well. Take a look in the "Background Processes"
              section in the settings window for more information. Get the extension here from{' '}
              <ExternalLink url={chromeExtensionUrl}>Chrome Webstore</ExternalLink> or for{' '}
              <ExternalLink url={firefoxExtensionUrl}>Firefox</ExternalLink>.
            </p>
          </>
        ),
      },
      {
        title: 'Tag Import/Export',
        content: (
          <>
            <p>
              You can save the tags stored in Allusion's internal database to the metadata of your
              image files. This allows you to view them in other applications, such as your file
              browser and tools like Adobe Bridge. This option is available in the "Import/Export"
              section of the settings window. Importing tags from file metadata can be performed in
              the same place.
              <br />
              Note that only the images shown in the gallery are affected by these operations!
            </p>
            <p>
              You can also import/export tags from selected files through the "Tagging" options in
              the file context menu. Extra properties are exported alongside the tags.
            </p>
          </>
        ),
      },
    ],
  },
  {
    title: 'Tagging',
    icon: IconSet.TAG,
    sections: [
      {
        title: 'Tag Setup',
        content: (
          <>
            <p>
              Although it is possible to create tags on the fly, it is recommended to set up useful
              tags in advance to take full advantage of the organized tag structures that can be
              created in the Tags panel. The Tags panel is separate from your locations. In it you
              are able to create, edit and organize your tags.
            </p>
            <p>
              To create a new tag, simply press the plus icon next to the header. You have to hover
              the mouse over the region for the icon to become visible. Alternatively right-click a
              tag and then select "New Tag" to create a sub-tag directly.
            </p>
            <p>
              To organize your tags, simply drag the list items across the Tags panel. You can drop
              items onto one another to create a hierarchy. In this way you can turn a list of many
              tags into a structured shape, so that it is easy for you to find the specific tags you
              were looking for. Alternatively, you can search for a tag by clicking the magnifier
              button at the header of the tags tree panel. You can also right-click any tag inside
              the File tags editor or the assigned tags list and select "Reveal in tags panel" to
              quickly find its location.
            </p>
            <p>
              You can set aliases, tag descriptions, implied relationships, and other settings for a
              tag through the tag's properties editor. To open it, use the contextual menu option
              "Edit Tag" or by selecting a tag and pressing the shortcut key "4".
            </p>
            <p>
              Tag descriptions support Markdown formatting and appear in tooltips when you hover
              over the description icon next to a tag in the tags tree panel, or over a tag option
              name in a tag selector. You can adjust the Markdown zoom level for fields, dialogs and
              tooltips in the Appearance settings.
            </p>
            <p>
              Finally, to remove or edit an entry, right-click it and choose an action from the
              context menu. The tag tree also supports versatile selection using modifier keys: hold{' '}
              <strong>Alt</strong> to select whole tag collections (a tag and its sub-tags);
              otherwise, only visible tags are selected. Hold <strong>Command</strong>/
              <strong>Control</strong> to enable additive/subtractive selection. Hold{' '}
              <strong>Shift</strong> to select multiple items in range.
            </p>
          </>
        ),
      },
      {
        title: 'Implied Tags and Inherited Tags',
        content: (
          <>
            <p>
              You can set implied relationships to a tag through the tag's properties editor, {'('}
              right-click "Edit Tag" or shortcut key "4"{')'}. When you tag a file, it also inherits
              all its ancestor tags and implied tags (and their implied tags as well) automatically,
              which are used in searches. For example, if the tag <em>dog</em> implies{' '}
              <em>mammal</em>, and <em>mammal</em> implies
              <em>animal</em>, then if you search for <em>animal</em>, files with the tag
              <em>dog</em> will also be included because of the implied relationship.
            </p>
            <p>
              Inherited tags can't be removed from a file unless you remove all the tags that cause
              them to be inherited automatically.
            </p>
            <p>
              It is possible to configure the visibility of tags and collections when they are
              inherited. You can decide exactly which tags appear in file thumbnails and tag lists
              by setting each tag’s "Visible When Inherited" status using the tag's right-click menu
              or the tag properties editor. You can also configure the global inherited tags
              visibility mode in the Appearance settings. Available modes are: Show all (even those
              with "Visible When Inherited" status disabled), Show only "Visible When Inherited"
              tags (default mode), and Do not show inherited tags.
            </p>
            <p>
              When exporting tags to file metadata, only the explicitly assigned tags get exported
              to the file. The automatically inherited tags will not be included unless you
              explicitly assign them to the file.
            </p>
          </>
        ),
      },
      {
        title: 'How to Tag an Image',
        content: (
          <>
            <p>There are several ways to tag your images and manage your collection efficiently:</p>
            <ul>
              <li>
                <strong>Drag and Drop:</strong> Drag a tag from the Tags panel directly onto an
                image or a selection of multiple images.
              </li>
              <li>
                <strong>The Tag Editor:</strong> Select one or more images, press <code>3</code> to
                open the Tag Editor, and assign or remove tags from the list.
              </li>
              <li>
                <strong>The Tag Summary Panel:</strong> Add tags directly to the focused file's tag
                list in the Tag Summary panel.
              </li>
              <li>
                <strong>Tagging Locations:</strong> Right-click a location folder and choose{' '}
                <em>"Edit Tags"</em> to automatically assign a specific tag to all files contained
                within it.
              </li>
              <li>
                <strong>Bulk Tag Pasting:</strong> Inside the Tag Editor, you can paste raw
                unstructured text, comma-separated values, or text with line breaks to quickly
                identify and assign tags in bulk.
              </li>
              <li>
                <strong>Local Tagging Service:</strong> You can connect and trigger an external
                tagging tool via a local HTTP interface. To learn how to configure this integration,
                check the <em>"Automatic Tagging"</em> section.
              </li>
            </ul>

            <p>
              To remove tags from one or more images, you can use either the Tag Editor or the Tag
              Summary panel. In both places, you will be able to remove individual tags or clear the
              entire set of tags on the selected image(s).
            </p>
            <p>
              When using the Tag Editor, you can hold <code>ALT + arrow keys</code> to navigate
              through the gallery items while keeping focus on the input field.
            </p>
          </>
        ),
      },
      {
        title: 'Recently used Tags',
        content: (
          <>
            <p>
              When using a tag to tag files or in a quick search, it will be added to the Recently
              Used Tags list. This list will be shown in all tag selectors as initial suggestions
              and can store up to 10 tags by default. This number can be changed, or the feature
              disabled entirely by setting it to 0 in the "Settings &gt; Usage Preferences &gt;
              Recently Used Tags" section.
            </p>
          </>
        ),
      },
      {
        title: 'Tag Palettes',
        content: (
          <>
            <p>
              Tag Palettes allow you to define restricted, custom lists of tags to avoid
              interference from the rest of your tag library. This is especially useful when
              classifying files within a predefined set of tags, keeping those specific tags
              immediately available in the selector's base state without needing to type or search
              for them, or search between them more efficiently.
            </p>
            <p>
              To open the Tag Palettes manager, click the settings button located right above the
              tag selectors, or use the shortcut "7". Inside the manager, you can create, rename,
              delete, and reorder your palettes, as well as add and organize their respective tags.
            </p>
          </>
        ),
      },
      {
        title: 'Navigation',
        content: (
          <>
            <p>
              When you have a large library of tags, it could be hard to find or remember where a
              tag is in the hierarchy. In this case, you can search for the tag by clicking the
              magnifier button at the header of the tags tree panel and typing a tag. You also can
              use the tag editor panel or the assigned tags in a file by right-clicking them to show
              the option "Reveal in tags panel" to quickly find a tag.
            </p>
          </>
        ),
      },
      {
        title: 'Automatic Tagging',
        content: (
          <>
            <p>
              You can set an endpoint to a locally hosted AI tagging service or any custom tagging
              implementation, allowing the app to send requests and automatically tag files with the
              service response. You can also configure the number of concurrent requests made to the
              service simultaneously. For more information, see the "Background Processes" section
              in the settings window.
            </p>
            <p>
              To automatically tag selected files, use the
              {' "Tagging... > Auto Tag Selected Using Tagging Service" '}
              option in the file context menu.
            </p>
            <p>
              You can also offer existing extra properties to the tagging service under
              {' "Tagging Service Extra Properties" '}
              in Settings &gt; Background Processes. Pick properties with the extra property
              selector and review them in the list below it. By default, the
              {' "Keep existing values" '}
              policy only fills properties that are currently absent on a file and never overwrites
              manual values; choosing {' "Overwrite existing values" '}
              replaces existing values too. The selection and policy are stored with your local
              application preferences, not in the database.
            </p>
            <h4>API Implementation Specifications</h4>
            <p>
              To interface properly with the application, your local server must expose a base URL
              (e.g., <code>http://localhost:5000</code>) and implement the following two
              <code>POST</code> endpoints:
            </p>
            <h4>1. Core Tagging Endpoint (Base URL)</h4>
            <p>
              The application triggers a <code>POST</code> request to the base URL for each
              individual file to retrieve its generated tags.
            </p>
            <div style={{ paddingLeft: '8px' }}>
              <strong>Request Body Format:</strong>
              <pre>{'{ "file": "<absolute_path>" }'}</pre>
              <p>
                When extra properties are selected, the request also includes an optional
                <code>extraProperties</code> array of the offered existing definitions:
              </p>
              <pre>
                {'{'}
                <br />
                {'  "file": "<absolute_path>",'}
                <br />
                {'  "extraProperties": ['}
                <br />
                {'    { "id": "<property_id>", "name": "<name>", "type": "text" | "number" },'}
                <br />
                {'    ... etc.'}
                <br />
                {'  ]'}
                <br />
                {'}'}
              </pre>
              <strong>Expected Response Format:</strong>
              <pre>
                {'{'}
                <br />
                {'  "tags": ['}
                <br />
                {'    { "name": "<tag1_name>" },'}
                <br />
                {'    { "name": "<tag2_name>" },'}
                <br />
                {'    ... etc.'}
                <br />
                {'  ],'}
                <br />
                {'  "extraProperties": {'}
                <br />
                {'    "<property_id>": "<text or number value>"'}
                <br />
                {'  }'}
                <br />
                {'}'}
              </pre>
              <p>
                The response <code>extraProperties</code> map is optional and keyed by offered
                property id; an omitted id means no proposal. Values are validated against the
                offered property type, and new extra property definitions are never created
                automatically. Returned values are applied according to the configured conflict
                policy. Older services that ignore the request field and return only
                <code>tags</code> keep working; the application also retries once without
                <code>extraProperties</code> if a service rejects the field with a validation error.
              </p>
            </div>
            <h4>2. Allowed Files Pre-Filter Endpoint</h4>
            <p>
              Before executing requests, the application hits the <code>/allowed-files/</code>{' '}
              sub-path via a <code>POST</code> request. This is used to pre-verify which paths from
              a selection the server is capable of processing.
            </p>
            <div style={{ paddingLeft: '8px' }}>
              <strong>Request Body Format:</strong>
              <pre>
                {'{'}
                <br />
                {'  "files": ['}
                <br />
                {'    "<absolute_path_1>",'}
                <br />
                {'    "<absolute_path_2>",'}
                <br />
                {'    ...'}
                <br />
                {'  ]'}
                <br />
                {'}'}
              </pre>

              <strong>Expected Response Format:</strong>
              <pre>
                {'{'}
                <br />
                {'  "allowed": ['}
                <br />
                {'    "<absolute_path_1>",'}
                <br />
                {'    ...'}
                <br />
                {'  ]'}
                <br />
                {'}'}
              </pre>
            </div>
          </>
        ),
      },
    ],
  },
  {
    title: 'Extra Properties',
    icon: IconSet.META_INFO,
    sections: [
      {
        title: 'Extra Properties',
        content: (
          <>
            <p>
              You can define extra properties and add values to files using the Extra File
              Properties Editor panel (shortcut key 5). Extra properties allow you to store
              additional information alongside your files and potentially use it to curate and
              organize your library even further.
            </p>
            <p>
              To create a new extra property definition, go to the Extra File Properties Editor and
              click the "+" plus icon button. Then enter a name for the new property and select one
              of the available creation options: currently, you can define properties of type number
              or text.
            </p>
            <p>
              To add an extra property to a file or multiple files, first select the files you want
              to edit. Then, go to the Extra File Properties Editor and click the "+" button to open
              the Extra Property Selector. You can search for a specific property using the text
              input and/or select the one you want to add. Properties already assigned to the
              selected files are listed first, followed by the remaining properties.
            </p>
            <p>
              To edit the value of an extra property for a file or group of selected files, use the
              Extra File Properties Editor. Number-type properties support positive decimal numbers.
              For text-type properties, double-click the value or click the pencil icon to edit:
              press Enter to create a new line and Ctrl/Cmd+Enter to save. Text values render as
              Markdown in the editor.
            </p>
            <p>
              To rename, remove from a file, or delete an extra property definition, right-click the
              property in the Extra File Properties Editor or in the Extra Property Selector.
              Choosing "Rename" turns the property name into an inline text field; press Enter or
              click away to save the new name, or press Escape to cancel. You can also double-click
              a property name in the Extra File Properties Editor to rename it.
            </p>
            <p>
              Numeric extra properties can also be used as file groups. In the context menu of a
              numeric property in the Extra Property Selector or the Extra File Properties Editor,
              use the "Use as file group" checkbox to switch it between an ordinary property and a
              file group. Existing file values are preserved when switching. See the "File Groups"
              page for details about grouping and ordering files.
            </p>
            <p>
              You can sort your files by extra property values using the "Sort by" option in the
              contextual menu or in the "Sort View Content" panel in the toolbar.
            </p>
            <p>
              You can also use extra properties to create advanced search criteria and filter files
              based on their values. File groups can be filtered separately from ordinary extra
              properties in both quick search and advanced search.
            </p>
            <p>
              Extra properties are exported to file metadata when using the "Export Tags to File
              Metadata" option in the import/export settings menu, and are read back by the
              corresponding import option. The values are preserved in the XMP metadata.
            </p>
          </>
        ),
      },
    ],
  },
  {
    title: 'File Groups',
    icon: IconSet.FILE_GROUP,
    sections: [
      {
        title: 'What are File Groups',
        content: (
          <>
            <p>
              File groups let you organize related files and control the order in which they appear,
              using a numeric extra property as a shared rank/index. They are useful for comic
              references, sequences of reference images, storyboards, or any set of files where
              ordering matters.
            </p>
            <p>
              A group is simply a numeric extra property marked as a group. Each file in the group
              stores its position as the numeric value of that property, called its rank. Files with
              a smaller rank appear first. A file can belong to several groups at once, and each
              group has its own independent ordering. Because groups are stored as extra properties,
              you can also see and edit their values in the Extra File Properties Editor and export
              them with your metadata like other extra properties.
            </p>
            <p>
              Only numeric extra properties can be groups. Text properties cannot be marked as
              groups, but any numeric property can be switched between an ordinary property and a
              group at any time without losing the values already assigned to your files.
            </p>
          </>
        ),
      },
      {
        title: 'Creating and Managing Groups',
        content: (
          <>
            <p>
              To turn an existing numeric extra property into a group, right-click it in the Extra
              Property Selector or in the Extra File Properties Editor and enable the checkbox "Use
              as file group". The property then appears in all group selectors, including the Groups
              panel, the "Add to Group..." menu and group search filters. Unchecking the option
              turns it back into an ordinary numeric extra property; the values stored on your files
              are kept either way.
            </p>
            <p>
              To create a new group directly, open any group selector and type a name that does not
              exist yet. Choose the "Create Group" option to create a numeric group with that name.
              Group selectors are available in the Groups panel toolbar, the "Add to Group..." file
              context menu, the group quick search option and the Group field in Advanced Search. In
              the regular Extra Property Selector you can also create new number or text properties
              with the "Create Property" options.
            </p>
            <p>
              To rename a group, right-click it in a selector or in the Extra File Properties Editor
              and choose "Rename". Type the new name and press Enter or click away to save; press
              Escape to cancel. In the Extra File Properties Editor you can also double-click the
              property name to start renaming.
            </p>
            <p>
              Right-clicking a group also gives you options to remove it from files or delete it.
              "Remove extra property from file(s)" removes membership and rank values only from the
              selected files. "Delete extra property and remove it from all files" permanently
              removes the group and its values from your library after you confirm the alert. To
              temporarily stop using a property as a group without deleting its values, uncheck "Use
              as file group" instead.
            </p>
          </>
        ),
      },
      {
        title: 'Adding and Removing Files',
        content: (
          <>
            <p>There are several ways to add files to a group:</p>
            <ul>
              <li>
                <strong>Groups panel toolbar:</strong> Select one or more files in the Gallery,
                choose the group in the Groups panel, and click "Add selected". If all selected
                files are already in the group, the button becomes "Remove selected" and asks for
                confirmation before removing their membership.
              </li>
              <li>
                <strong>Gallery context menu:</strong> Right-click selected files in the Gallery,
                open "Add to Group..." and choose a group. You can also type a new name there to
                create a group and add the selected files in one step.
              </li>
              <li>
                <strong>Drag and drop:</strong> Drag selected files from the Gallery onto the group
                list in the Groups panel. Drop between thumbnails to insert them at that position in
                the order.
              </li>
              <li>
                <strong>Extra properties editor:</strong> Give a file a value for the group property
                directly, just like any other numeric extra property.
              </li>
            </ul>
            <p>
              When files are added through the group actions, existing members keep their ranks and
              new members are placed after them. To remove a file, right-click its thumbnail in the
              Groups panel and choose "Remove file from active group", or select files in the
              Gallery and use "Remove selected" in the panel toolbar. Removing a file from a group
              only removes its membership and rank; the file remains in your library.
            </p>
          </>
        ),
      },
      {
        title: 'Groups Panel',
        content: (
          <>
            <p>
              The Groups panel is a dockable panel titled "Groups". In the default workspace it
              occupies its own column between the Content area and the right-side panel section.
              Like any other panel, it can be hidden, moved, grouped into tabs, collapsed, or
              floated, and you can toggle it from its toolbar button.
            </p>
            <p>The panel toolbar contains:</p>
            <ul>
              <li>
                <strong>Group selector:</strong> Shows the active group and opens a selector that
                lists only groups. Use it to switch groups or create a new one by typing a name.
                Right-click a group to rename it, remove it from files, delete it, or toggle "Use as
                file group".
              </li>
              <li>
                <strong>Add selected / Remove selected:</strong> Adds the selected Gallery files to
                the active group, or removes them when every selected file already belongs to it.
              </li>
              <li>
                <strong>Reload:</strong> Reloads the current group's list. While "Sync with Gallery"
                is on, it loads a page centered on the selected Gallery file.
              </li>
              <li>
                <strong>Sync with Gallery:</strong> A toggle that is on by default and keeps the
                panel linked to the Gallery. When enabled, selecting a file in the Gallery scrolls
                to that file in the group list, loads the surrounding page if needed, and switches
                to one of the file's groups if the active group does not contain it. Turn it off to
                browse a group independently of the Gallery selection. The preference is remembered
                between sessions.
              </li>
              <li>
                <strong>View group in main gallery:</strong> Replaces the current Gallery filters
                with this group's membership filter and sorts the Gallery by the group's rank in
                ascending order.
              </li>
            </ul>
            <p>
              The member list is virtualized so large groups stay responsive. It switches
              automatically between a vertical and a horizontal layout depending on which direction
              has more room in the panel, using square thumbnails with the filename and rank. Scroll
              near the beginning or end of the loaded list to load older or newer pages
              automatically; a loading indicator appears while a page is requested, and a retry
              action is offered if loading fails. If the panel is in an error state or the group has
              no files, an inline message explains what happened.
            </p>
            <p>
              Clicking a thumbnail selects that file in the Gallery and reveals it. If the Gallery
              is not already showing the group, Allusion switches the Gallery to the group's ordered
              view first, then selects and centers the file. Selected Gallery files are highlighted
              in the list, and while "Sync with Gallery" is on the active file is highlighted and
              kept in view. Right-click a thumbnail to remove that file from the active group.
            </p>
          </>
        ),
      },
      {
        title: 'Ordering Files and Ranks',
        content: (
          <>
            <p>
              Members are ordered from the smallest rank to the largest. Each file has a numeric
              rank shown below its thumbnail. To change the order, drag a thumbnail and drop it
              before or after another file; a drop indicator shows the insertion point. Dragging
              near the edge of the list scrolls it automatically. To drop before the first or after
              the last loaded file, first load the adjacent page by scrolling in that direction.
            </p>
            <p>
              You can also edit a rank directly: click the rank number below a thumbnail, or focus a
              row and press Enter or F2, then type a finite number and press Enter to apply or
              Escape to cancel. Invalid input keeps the editor open and marked as invalid. A group
              can use whole-number ranks or decimal ranks. If the entered rank collides with another
              file, or a decimal gap becomes too small, Allusion automatically adjusts the affected
              ranks so the group stays ordered with unique positions. The list updates immediately
              and then confirms the final rank from the library.
            </p>
            <p>Keyboard shortcuts in the member list:</p>
            <ul>
              <li>
                <code>Arrow keys</code>: Move focus between rows in the panel's current orientation.
              </li>
              <li>
                <code>Alt+Arrow keys</code>: Move the focused file one position earlier or later in
                the group.
              </li>
              <li>
                <code>Enter</code> or <code>F2</code>: Edit the focused file's rank.
              </li>
              <li>
                <code>Escape</code>: Cancel rank editing.
              </li>
            </ul>
          </>
        ),
      },
      {
        title: 'Groups in the Gallery and Search',
        content: (
          <>
            <p>
              In addition to the "View group in main gallery" button, you can open a group view from
              the Groups panel by clicking any member thumbnail. The Gallery replaces its current
              filters with the group membership criterion and sorts ascending by the group's rank.
              To reverse the order while viewing a group, open the Sort menu in the Gallery toolbar
              or context menu and choose "Reverse file group order". This option appears only when
              the Gallery is filtered to a single group and sorted by that group's rank; it toggles
              the sort direction without changing the filter or the sorted property.
            </p>
            <p>Groups can also be used directly in searches:</p>
            <ul>
              <li>
                <strong>Quick search:</strong> While typing in the quick search bar, choose "Search
                for files in a group" from the suggestions, then pick a group in the group-only
                selector. This adds a criterion such as{' '}
                <code>Group: "Comic pages" Exists in File</code>.
              </li>
              <li>
                <strong>Advanced search:</strong> Choose "Group" as the field in a criteria row,
                then select the group. The operator is fixed to "Exists in File" and the value field
                is not editable. You can combine group criteria with tags and other file properties
                like any other search criterion.
              </li>
            </ul>
            <p>
              In both places, a group criterion matches files that have a value assigned to that
              group, including files with a rank of zero. Ordinary extra property filters remain
              available for both groups and regular properties; group-related labels distinguish
              groups from ordinary extra properties.
            </p>
          </>
        ),
      },
    ],
  },
  {
    title: 'Search',
    icon: IconSet.SEARCH,
    sections: [
      {
        title: 'Quick Search',
        content: (
          <>
            <p>
              In Allusion there are several ways to find specific images. By default, the search bar
              lets you look for images based on their tags. You can press Ctrl-F to focus on the
              searchbar quickly. The advanced search can be accessed from the three dots icon in the
              upper right corner of Allusion. or by pressing Ctrl-Shift-F.
            </p>
            <p>
              The searchbar that is always visible in the toolbar is the quickest way to search.
              Once you start typing, Allusion will make suggestions with an indication of any parent
              tags. Select the item from the list to add it to your search. You can narrow down an
              image by searching for several tags at once. If you search for two tags, by default,
              Allusion will return all images that have both tags assigned. You can change this
              behavior with the two circles icon on the right side of the search bar to return all
              images that have any of the two tags assigned instead. Finally keep in mind that
              Allusion will search for child tags recursivly by default. You can use the advanced
              search to exclude child tags from the result.
            </p>
            <p>
              If you press Alt while selecting the search bar, an alternative menu will appear that
              allows you to quickly create different types of search criteria based on the text in
              the search bar. Such as searching the text/value in an extra property or in the file
              path.
            </p>
            <p>
              The quick search suggestions also include "Search for files in a group". Choosing it
              opens the group selector so you can pick a group, and adds a group criterion such as{' '}
              <code>Group: "Comic pages" Exists in File</code> to your search.
            </p>
            <p>You can also quickly refresh the gallery using the R shortcut.</p>
          </>
        ),
      },
      {
        title: 'Advanced Search',
        content: (
          <>
            <p>
              The advanced search can be opened by pressing the three dots icon in the upper right
              corner of Allusion, or by using the Ctrl-Shift-F shortcut. In that window you are able
              to create as many search criteria as you wish by listing them up. Enter your criteria
              in the criteria builder section of the advanced search. Then use the plus icon on the
              right side to add the finished criteria to the query editor below. Clicking on search
              will return all images that match with the criteria in the query editor, not with
              anything that is entered in the criteria builder.
            </p>
            <p>
              To take a closer look, each row in the interface represents one criteria and consists
              of three input fields. First select the type of information you want to look for. You
              can search for tags and file properties such as their name, size, type and creation
              date. You can then select an operator such as "equals", "greater than", "includes"
              etc. Finally you can enter the value of the selected property you wish to look for.
              Adding multiple criteria will again help you narrow down a search result.
            </p>
            <p>
              The "Group" field lets you filter by a file group: selecting it opens the group-only
              selector and keeps the operator fixed to "Exists in File", with the value field
              disabled. Group criteria can be combined with tags and other criteria in the same
              search.
            </p>
            <p>
              To provide some extra control when searching with multiple queries, you can swap
              between finding images that match all entered queries, or any of them. This toggle is
              available at the bottom of the advanced search panel, and at the right in the search
              bar when two or more queries have been entered.
            </p>
          </>
        ),
      },
    ],
  },
  {
    title: 'Inspection',
    icon: IconSet.INFO,
    sections: [
      {
        title: 'Content Area',
        content: (
          <>
            <p>
              The content area is the area in which your images are listed in the center of the
              window. There are several preferences you can set in the toolbar that will influence
              the way your images are listed. You can choose between several view modes by using the
              dropdown menu in the toolbar, or by right clicking anywhere in the content area. You
              can also sort the images according to various criteria. Finally, you can also change
              the size of your thumbnails. This can be changed in the context menu too, as well as
              in the settings menu.
            </p>
          </>
        ),
      },
      {
        title: 'Image Details',
        content: (
          <>
            <p>
              The Inspector shows intrinsic details of the focused file: filename, type or
              extension, dimensions, size and dates, plus its file path with an action to open it in
              the file explorer. Outside the full-size slide view it also shows a thumbnail preview.
              You can open or close it at any time with the Inspector shortcut (<code>2</code>) or
              the information button in the toolbar. Like every panel other than the Content area,
              the Inspector can be moved, tabbed, collapsed, floated, or closed; see the "Interface
              and Panels" page.
            </p>
            <p>
              EXIF metadata and the Markdown image description are available in the File Info panel
              (shortcut <code>6</code>). Tags are managed in the Tag Summary panel or the Tag
              Editor, and extra properties in the Extra File Properties Editor.
            </p>
          </>
        ),
      },
      {
        title: 'Image Preview Window',
        content: (
          <>
            <p>
              You can also preview images in a separate window by selecting an image and pressing
              the spacebar. The preview window will open and display your images. It is however
              important to take note that the preview window will only allow you to cycle through
              images in your selection. You can therefore select multiple images and preview just
              those in the new window. Press spacebar again to close the window.
            </p>
          </>
        ),
      },
    ],
  },
];
