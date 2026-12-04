import { layoutSeason } from '../site/layout.js';
/** Fold state with every event at `level` and every group tile spread into its events. */
export const foldAll = (data, level) => new Map([...data.events.map((e) => [e.id, level]), ...[...new Set(layoutSeason(data).groupOf.values())].map((id) => [id, 1])]);
