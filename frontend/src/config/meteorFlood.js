// The one METEOR flood map shown as a reference overlay: Fluvial (Defended),
// 1-in-100 years. Matches METEOR_FLOOD_TYPE and METEOR_FLOOD_RETURN_PERIOD in
// backend/app/data/config.py, which the flood_hazard_meteor criterion uses.
export const METEOR_FLOOD_TYPE = 'fd'
export const METEOR_FLOOD_RETURN_PERIOD = 100
export const METEOR_FLOOD_NAME = `Fluvial (Defended), 1-in-${METEOR_FLOOD_RETURN_PERIOD}y`
export const METEOR_LAYER_ID = `${METEOR_FLOOD_TYPE}-1in${METEOR_FLOOD_RETURN_PERIOD}`
