import { sanitizeExpiredRoll } from '../pipeline/expiredRescue.js';

// Separate import sessions and known stocks, even when both are colour
// negatives. A later selection within this group may describe a smaller roll.
export function rollGroup(item) {
  const stock = String(item.settings?.filmEdge?.filmName || '').trim().toUpperCase();
  return JSON.stringify([item.importId || '', stock, Boolean(item.settings?.positiveMonochrome)]);
}

// `shown`: how the open photo stands, where its recipe in the queue is older than the screen.
export function rollCandidates(queue, current, shown = current?.settings) {
  if (!current?.selected) return [];
  const group = rollGroup({ importId: current.importId, settings: shown });
  return queue.filter(item => item.selected && !item.expiredMatch && (item === current || rollGroup(item) === group));
}

export function readMatch(value) {
  if (!value || typeof value.id !== 'string' || !value.id || value.id.length > 80 ||
      typeof value.interpretation !== 'string' || value.interpretation.length > 64) return null;
  const roll = sanitizeExpiredRoll(value.roll);
  return roll ? { id: value.id, interpretation: value.interpretation, roll } : null;
}

export function memberCorrection(item, interpretation) {
  const match = item?.expiredMatch;
  return match?.interpretation === interpretation ? match.roll : null;
}

export function sameMembers(before, after) {
  return before.length === after.length && before.every((item, i) => after[i] === item);
}
