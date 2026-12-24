// The one METEOR flood map shown as a reference overlay: Fluvial (Defended),
// 1-in-100 years. Matches METEOR_FLOOD_TYPE and METEOR_FLOOD_RETURN_PERIOD in
// backend/app/data/config.py, which the flood_hazard_meteor criterion uses.
export const METEOR_FLOOD_TYPE = 'fd'
export const METEOR_FLOOD_RETURN_PERIOD = 100
export const METEOR_FLOOD_NAME = `METEOR river flood model, 1-in-${METEOR_FLOOD_RETURN_PERIOD}-year`
export const METEOR_LAYER_ID = `${METEOR_FLOOD_TYPE}-1in${METEOR_FLOOD_RETURN_PERIOD}`

/** The browser version's own tiles, made by backend/scripts/make_meteor_tiles.py, which has the same colours. */
export const METEOR_DEPTHS = [
  ['#b3e5fc', 'up to 0.5 m'],
  ['#4fc3f7', '0.5 to 1 m'],
  ['#0288d1', '1 to 2 m'],
  ['#01579b', '2 m or more'],
  ['#78909c', 'permanent water'],
]
export const METEOR_TILES = { tileSize: 512, minzoom: 4, maxzoom: 10, bounds: [79.7, 26.0, 88.6, 30.8] }
