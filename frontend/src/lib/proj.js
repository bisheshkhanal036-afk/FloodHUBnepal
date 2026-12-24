// EPSG:32645 (WGS 84 / UTM Zone 45N) <-> EPSG:4326 (WGS 84 lon/lat),
// mirroring backend/app/data/aoi.py's own CRS convention (SPEC.md, "CRS
// convention"): the risk surface's grid is stored in EPSG:32645 meters,
// but MapLibre places it on a Web Mercator map (see mercatorPicture.js).
import proj4 from 'proj4'

proj4.defs('EPSG:32645', '+proj=utm +zone=45 +datum=WGS84 +units=m +no_defs +type=crs')

export const toWgs84 = proj4('EPSG:32645', 'EPSG:4326')
