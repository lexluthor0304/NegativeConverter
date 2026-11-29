// What's New rewritten after the fact, by full commit hash: the lines here go
// out instead of the commit's own "Whats-New:" lines (store_changes.mjs).
// For a squash merge whose message collected every step of its branch, so
// that customers read one account of the change and not its history. An
// empty list makes the commit no news. Entries can go once every store has
// passed the version.
export const REWRITES = {
  // Film border: more brands and stocks (#367): twenty lines, some of them
  // corrections of earlier ones (Kentmere 400's wording went there and back).
  '9021b6283a7ff911f733a9a651798c28d991606a': [
    'New film border styles: Ilford Delta (100, 400, 3200), Agfa Vista (200, 400), Rollei RPX, Fujifilm Acros II and Harman Phoenix (200, II).',
    'The Kentmere border now covers Kentmere 100, 200 and 400, with both "K 400" and "KENTMERE PAN 400" prints.',
    'Film borders match real film more closely: letters, frame numbers, emulsion codes and DX barcodes on Ilford, Kentmere, Fujicolor, AgfaPhoto, CineStill and Kodak black-and-white borders were measured again on actual rolls.',
    'FP4 Plus, Delta 100, Delta 3200, Superia 200 and Fujifilm 400 borders carry their own DX code.',
  ],
  // Film border: more edge-marking stocks and corrections (#370): eleven lines.
  'eca7f1c85d60dac34c1dde6d64df38a587371c4b': [
    'More film border prints: Ilford Pan F Plus, XP2 Super and Ortho Plus; Fujifilm Velvia 50 and 100; Kodak Elite Chrome EBX and ED-3, Pro Image 100 and T-Max P3200; Rollei Retro 400S, Superpan 200 and RPX 25; Bergger Pancro 400.',
    'Film borders follow real rolls more closely: edge codes that differ from roll to roll, DX bar codes for Ektar 100, ColorPlus 200 and Pro Image 100, and the letter shapes of Fujifilm and Elite Chrome borders.',
  ],
};
