// The address of the canvas: preview.html with the UI5 and the theme it
// boots. index.html computes the same address in an inline script, to
// start the canvas before the editor's modules are loaded -
// test/early-preview.test.mjs holds the two to each other; loadPreview( )
// in src/ui/preview.js loads the canvas anew should they ever differ.
import { canvasUi5 } from './store.js';
import { canvasTheme } from './canvas-theme.js';

export function previewUrl() {
  const q = new URLSearchParams();
  if (canvasUi5()) q.set('ui5', canvasUi5());
  q.set('theme', canvasTheme());
  return `preview.html?${q}`;
}
