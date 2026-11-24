// A piece page shows in the reader's iframe. The server sends it with a CSP `sandbox`, so the page is an opaque origin: the viewer cannot
// look inside it, and `position:fixed` of its enlarged diagram (`#zoom`, made by skill/scripts/pieces.py) only covers the iframe.
// This script is added to the pages that have that dialog, when they are served, so the pages already built need no rebuild. It tells the
// viewer when the dialog opens or closes (the viewer then makes the iframe cover the window), and fits the diagram again when the page is resized.
// The dialog is found by its id, `zoom`: a rename in pieces.py breaks it, and the `umlDiagramEnlarges` scenario of tools/viewer-check.ts shows it.
const DIALOG_MARK = "id='zoom'";

const BRIDGE = `<script>
(function () {
  var dialog = document.getElementById('zoom'), open = false;
  if (!dialog || parent === window) return;
  new MutationObserver(function () {
    if (open === !dialog.hidden) return;
    open = !dialog.hidden;
    parent.postMessage({ flowMapZoom: open }, '*');
  }).observe(dialog, { attributes: true, attributeFilter: ['hidden'] });
  addEventListener('resize', function () { if (open) dialog.querySelector('[data-act=reset]').click(); });
})();
</script>`;

/** The page with the bridge at its end; any other file, and a page without the dialog, comes back as it is. */
export function withZoomBridge(page: Buffer): Buffer {
  return page.includes(DIALOG_MARK) ? Buffer.concat([page, Buffer.from(BRIDGE)]) : page;
}
