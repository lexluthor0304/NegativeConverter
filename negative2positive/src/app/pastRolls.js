// The rolls that were worked on before: the one the recovery copy holds, and those that were
// closed since the page was opened. A roll that was edited and whose photos are opened again has
// its edits back without anybody asking for them; until then the last one can be reopened with
// one press.
const MOST = 8;
const nameOf = file => `${file.name}|${file.size}`;

/**
 * A roll: { project (rollProject.js), files: its originals in the project's order while the page
 * still holds them, or null, activeIndex: the photo that was open }.
 */
export function createPastRolls() {
  let rolls = [];
  // The same photos are the same roll, whatever was done to them since.
  const key = roll => roll.project.files.map(nameOf).sort().join('\n');
  return {
    keep({ project, files = null, activeIndex = 0 }) {
      const roll = { project, files, activeIndex };
      rolls = [roll, ...rolls.filter(other => key(other) !== key(roll))].slice(0, MOST);
      return roll;
    },
    /** The one that was put away last, or null. */
    get latest() { return rolls[0] || null; },
    /** The edited roll that at least half of `files` are from, the last one first, or null. */
    holding(files) {
      return rolls.find(({ project }) => {
        if (!project.files.some(entry => entry.edited)) return false;
        const known = new Set(project.files.map(nameOf));
        const found = files.filter(file => known.has(nameOf(file))).length;
        return found > 0 && found * 2 >= files.length;
      }) || null;
    },
    forget(roll) { rolls = rolls.filter(other => other !== roll); },
    clear() { rolls = []; },
  };
}
