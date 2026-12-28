// The pages about film and the app, one module each. scripts/generate-search-pages.mjs writes
// the HTML: the text a visitor reads and the structured data come from the same place.
//
// A page is { path, lang, published, title, description, heading, lead, sections, faqs } and,
// where they apply, `howTo` (steps, shown where a section says 'steps'), `picture` (what lies
// on the light table beside the heading), `related` (paths) and `summary`, the line under the
// page's name where another page links to it.
import { localizedHomes } from './localized-homes.mjs';
import guide from './pages/guide.mjs';
import raw from './pages/raw.mjs';
import proraw from './pages/proraw.mjs';
import batch from './pages/batch.mjs';
import orangeMask from './pages/orange-mask.mjs';
import filmType from './pages/film-type.mjs';
import slide from './pages/slide.mjs';
import repair from './pages/repair.mjs';
import filmBorder from './pages/film-border.mjs';
import alternative from './pages/alternative.mjs';
import about from './pages/about.mjs';
import zh from './pages/zh.mjs';
import ja from './pages/ja.mjs';

export const updated = '2026-12-23';
export const searchPages = [guide, raw, proraw, batch, orangeMask, filmType, slide, repair, filmBorder, alternative, about, zh, ja, ...localizedHomes];
