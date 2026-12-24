// Beside the GeoTIFF downloads: the data keep their own licences, and some do not mix well.
const ODBL_LAYERS = ['dist_to_river', 'dist_to_road', 'building_density', 'flood_hazard_meteor']

export default function ShareAlikeNote({ criteria }) {
  if (!import.meta.env.VITE_NO_SERVER) return null
  const ids = (criteria ?? []).map((c) => c.id)
  const mixes = ids.includes('soil_infiltration') && ids.some((id) => ODBL_LAYERS.includes(id))
  return (
    <p className="panel__hint">
      The data behind these files keep their own licences, listed below.
      {mixes &&
        ' This map combines OpenStreetMap or METEOR data (ODbL) with OpenLandMap soil data (CC BY-SA 4.0). Both have share-alike terms that may conflict, so check them before you pass the files on.'}
    </p>
  )
}
