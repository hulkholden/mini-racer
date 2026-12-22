/**
 * Canonical logical asset keys for every school-desk prop.
 * Shared across Sculta model compilation, asset bundling, dev server, and runtime placement.
 */
export type DeskPropAssetRef =
  | 'prop/textbook'
  | 'prop/textbook-stack'
  | 'prop/spiral-notebook'
  | 'prop/calculator'
  | 'prop/set-square'
  | 'prop/protractor'
  | 'prop/compass'
  | 'prop/pencil'
  | 'prop/pen'
  | 'prop/highlighter'
  | 'prop/pencil-sharpener'
  | 'prop/pencil-shavings'
  | 'prop/pencil-case'
  | 'prop/pencil-cup'
  | 'prop/geometry-tin'
  | 'prop/card-box'
  | 'prop/eraser'
  | 'prop/mini-eraser'
  | 'prop/stapler'
  | 'prop/tape-dispenser'
  | 'prop/glue-stick'
  | 'prop/sticky-notes';

export interface PropAssetCatalogEntry {
  readonly id: DeskPropAssetRef;
  /** Filename stem for `models/props/<slug>.sculta` and `resources/props/<slug>.glb`. */
  readonly slug: string;
}

export const DESK_PROPS_BUNDLE_URL = './assets/desk-props.bin';

export const DESK_PROP_CATALOG: readonly PropAssetCatalogEntry[] = [
  { id: 'prop/textbook', slug: 'textbook' },
  { id: 'prop/textbook-stack', slug: 'textbook-stack' },
  { id: 'prop/spiral-notebook', slug: 'spiral-notebook' },
  { id: 'prop/calculator', slug: 'calculator' },
  { id: 'prop/set-square', slug: 'set-square' },
  { id: 'prop/protractor', slug: 'protractor' },
  { id: 'prop/compass', slug: 'compass' },
  { id: 'prop/pencil', slug: 'pencil' },
  { id: 'prop/pen', slug: 'pen' },
  { id: 'prop/highlighter', slug: 'highlighter' },
  { id: 'prop/pencil-sharpener', slug: 'pencil-sharpener' },
  { id: 'prop/pencil-shavings', slug: 'pencil-shavings' },
  { id: 'prop/pencil-case', slug: 'pencil-case' },
  { id: 'prop/pencil-cup', slug: 'pencil-cup' },
  { id: 'prop/geometry-tin', slug: 'geometry-tin' },
  { id: 'prop/card-box', slug: 'card-box' },
  { id: 'prop/eraser', slug: 'eraser' },
  { id: 'prop/mini-eraser', slug: 'mini-eraser' },
  { id: 'prop/stapler', slug: 'stapler' },
  { id: 'prop/tape-dispenser', slug: 'tape-dispenser' },
  { id: 'prop/glue-stick', slug: 'glue-stick' },
  { id: 'prop/sticky-notes', slug: 'sticky-notes' },
];
