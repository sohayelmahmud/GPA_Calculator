// Home grid menu (Jim, 21-22 Dec 2026): GPA took the 5th navbar
// slot from Explore, so the extra features live behind the grid
// icon top-left of Home. Flat panel, sections divided by space,
// no cards (his Telegram-style reference). Order (Jim, 22 Dec):
// top Dark mode + Notifications; middle starred features above a
// "New Features" row that opens a nested grid of every feature
// (starring there pins it into the middle, above New Features);
// Settings last section.
export const GRID_FEATURES = ['attendance', 'resources', 'timer'] as const;
export type GridFeature = (typeof GRID_FEATURES)[number];

export function isGridFeature(value: unknown): value is GridFeature {
  return typeof value === 'string' && (GRID_FEATURES as readonly string[]).includes(value);
}

/** Validate stored favourites: known features only, deduped, menu order. */
export function validateGridFavourites(value: unknown): GridFeature[] | null {
  if (!Array.isArray(value) || value.length > GRID_FEATURES.length) return null;
  if (!value.every(isGridFeature)) return null;
  return GRID_FEATURES.filter((feature) => value.includes(feature));
}

export function toggleGridFavourite(
  favourites: readonly GridFeature[],
  feature: GridFeature,
): GridFeature[] {
  const next = favourites.includes(feature)
    ? favourites.filter((f) => f !== feature)
    : [...favourites, feature];
  return GRID_FEATURES.filter((f) => next.includes(f));
}

/**
 * Middle section: starred features (menu order) sit above the
 * New Features row; the nested grid always lists every feature,
 * starred or not, so a star can be added or removed there.
 */
export function gridMenuSections(favourites: readonly GridFeature[]): {
  favourites: GridFeature[];
  features: GridFeature[];
} {
  return {
    favourites: GRID_FEATURES.filter((f) => favourites.includes(f)),
    features: [...GRID_FEATURES],
  };
}
