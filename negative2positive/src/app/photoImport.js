// How photos come in: the pickers and a drop anywhere in the window. With nothing open they
// start a roll. With a roll open they join it, whatever is being done to the photo on screen;
// only a project that brings its own originals puts the open roll away.
import { isProjectFileName } from './rollProject.js';

/**
 * locked(): an export owns the roll. begin(): empties the roll for a new one. add(files): queues
 * them and returns the new items. firstItem(): the photo at the head of the list as shown.
 * open(item): opens a photo. openProject(file), pendingProject(), applyProject(): rollProject.js's
 * restore. recall(files): makes the roll these photos were in before the pending project.
 * announce(added, files): says what joined the roll on screen.
 */
export function createPhotoImport({ state, locked, begin, add, firstItem, open, openProject, recall, pendingProject, applyProject, announce }) {
  return {
    take(files) {
      if (locked() || !files.length) return [];
      const project = files.find(file => isProjectFileName(file.name));
      const photos = files.filter(file => file !== project);
      // A project on its own is for the photos that are open.
      if (project && !photos.length && state.fileQueue.length) { void openProject(project); return []; }
      const joins = state.fileQueue.length > 0 && !project;
      if (!joins) {
        begin();
        if (!project) recall(photos);
      }
      const added = add(photos);
      if (project) void openProject(project);
      else if (pendingProject()) void applyProject();
      else if (!state.originalImageData && !(joins && state.photoSwitchTarget)) {
        const first = joins ? added[0] : firstItem();
        if (first) open(first);
      } else if (joins) announce(added, photos);
      return added;
    },
  };
}
