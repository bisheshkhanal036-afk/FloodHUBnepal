// Static credits content for the landing page's Credits section and the
// in-tool About modal (Sidebar.jsx). This is deliberately NOT a live API
// call: the landing page is shown before any AOI/compute exists, so
// there is no request in flight yet to read attribution off of.
//
// SOURCE_ATTRIBUTIONS below are copied VERBATIM from
// backend/app/data/attribution.py's own constants -- the same strings
// ResultPanel already renders from a live compute response's
// `result.attribution`. If those backend constants ever change, this
// file needs a matching update to stay in sync (there's no automated
// link between the two, since this file exists precisely so the credits
// page doesn't need a backend round-trip).
//
// Real gap closed here: only DEM/WorldCover/OSM were ever mirrored to
// this file, even after NDVI, population_density, soil_infiltration,
// rainfall, and precipitation_chirps were each added as registered
// criterion sources (backend/app/overlay/sources.py) with their own
// attribution constants (backend/app/data/attribution.py) -- all five
// were missing from the landing page / About modal credits entirely.
export const SOURCE_ATTRIBUTIONS = [
  // Only the version without a server uses GEM-15.
  ...(import.meta.env.VITE_NO_SERVER
    ? [{ id: 'gem15', name: 'Google GEM-15 v1.1', text: 'This dataset is produced by Google. GEM-15 v1.1 terrain model, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). https://doi.org/10.31223/X55N75' }]
    : []),
  {
    id: 'dem',
    name: 'Copernicus GLO-30 DEM',
    text: 'Copernicus GLO-30 DEM: © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.',
  },
  {
    id: 'worldcover',
    name: 'ESA WorldCover',
    text: 'Zanaga, D., Van De Kerchove, R., Daems, D., De Keersmaecker, W., Brockmann, C., Kirches, G., Wevers, J., Cartus, O., Santoro, M., Fritz, S., Lesiv, M., Herold, M., Tsendbazar, N.E., Xu, P., Ramoino, F., Arino, O. (2022). ESA WorldCover 10 m 2021 v200. https://doi.org/10.5281/zenodo.7254221 Licensed CC BY 4.0, https://creativecommons.org/licenses/by/4.0/',
  },
  {
    id: 'osm',
    name: 'OpenStreetMap',
    text: '© OpenStreetMap contributors, available under the Open Database License (openstreetmap.org/copyright). Buildings, road network, and waterways (rivers/streams/canals) for exposure and hydrological criteria. https://opendatacommons.org/licenses/odbl/1-0/',
  },
  {
    id: 'ndvi',
    name: 'Sentinel-2 (NDVI)',
    text: 'Contains modified Copernicus Sentinel-2 L2A data, processed by ESA; accessed via Element 84 Earth Search (AWS Open Data). NDVI computed from the near-infrared (B08) and red (B04) bands.',
  },
  {
    id: 'population',
    name: 'Meta/CIESIN HRSL',
    text: 'Meta and Center for International Earth Science Information Network - CIESIN - Columbia University. 2022. High Resolution Settlement Layer (HRSL). Source imagery for HRSL © 2016 Maxar. Licensed CC BY 4.0, https://creativecommons.org/licenses/by/4.0/.' +
      (import.meta.env.VITE_NO_SERVER ? ' Scaled in each district to the 2023 population projection of the UN Population Fund (UNFPA, COD-PS), licensed CC BY 3.0 IGO. https://data.humdata.org/dataset/cod-ps-npl' : ''),
  },
  {
    id: 'soil',
    name: 'OpenLandMap sand content',
    text: 'Hengl, T. and OpenGeoHub Foundation. Sand content in % (0cm depth), 250m resolution (OpenLandMap). https://doi.org/10.5281/zenodo.2525662. Licensed CC BY-SA 4.0. https://creativecommons.org/licenses/by-sa/4.0/',
  },
  {
    id: 'chirps',
    name: 'CHIRPS satellite precipitation',
    text: 'Funk, C., Peterson, P., Landsfeld, M., Pedreros, D., Verdin, J., Shukla, S., Husak, G., Rowland, J., Harrison, L., Hoell, A., and Michaelsen, J. (2015). The climate hazards infrared precipitation with stations—a new environmental record for monitoring extremes. Scientific Data, 2, 150066. https://doi.org/10.1038/sdata.2015.66. Climate Hazards Center, UC Santa Barbara — public domain.',
  },
  {
    id: 'chirps-prelim',
    name: 'CHIRPS v3 preliminary daily precipitation',
    text: 'Funk, C. et al. (2015). The climate hazards infrared precipitation with stations — a new environmental record for monitoring extremes. Scientific Data, 2, 150066. https://doi.org/10.1038/sdata.2015.66. CHIRPS v3 preliminary daily data (Climate Hazards Center, UC Santa Barbara + USGS), IMERG-disaggregated. Public domain / CC BY 4.0.',
  },
  {
    id: 'meteor',
    name: 'METEOR Project flood hazard maps',
    text: 'Nepal flood hazard maps: METEOR Project Consortium (published 2019-03-06), produced using the Fathom global flood hazard modelling framework (Sampson et al., 2015, https://doi.org/10.1002/2015WR016954; Smith et al., 2015, https://doi.org/10.1002/2014WR015814) on the MERIT global DEM/hydrography (Yamazaki et al., 2017, https://doi.org/10.1002/2017GL072874; Yamazaki et al., 2019, https://doi.org/10.1029/2019WR024873). Licensed under the Open Data Commons Open Database License (ODbL): https://opendatacommons.org/licenses/odbl/index.html. Source: https://maps.meteor-project.org/map/flood-npl/',
  },
].filter((s) => !import.meta.env.VITE_NO_SERVER || !['ndvi', 'chirps-prelim'].includes(s.id))

// Three additional data sources used by this project (AOI/basin/
// district selection and the Nepal boundary refinement) that don't go
// through overlay compute's per-request attribution list, so they
// aren't in SOURCE_ATTRIBUTIONS above -- credited separately here
// instead. None has a formal attribution constant in the backend the
// way DEM/WorldCover/OSM do (see backend/app/data/attribution.py), so
// these descriptions are written from the source references already in
// backend/app/data/basins.py, districts.py, and config.py's own
// comments, not a verbatim copy of a backend string.
export const ADDITIONAL_SOURCE_CREDITS = [
  // The same outlines. The browser version hands them out as files, which only the
  // licence of BasinATLAS allows.
  import.meta.env.VITE_NO_SERVER ? {
    id: 'basinatlas',
    name: 'BasinATLAS (HydroATLAS)',
    text: 'BasinATLAS v1.0, levels 8 and 9 — basin outlines used for basin-based AOI selection, at a coarser or finer resolution respectively. https://www.hydrosheds.org/hydroatlas. Licensed CC BY 4.0. Modified: cut to the area around Nepal and simplified. Linke, S., Lehner, B., Ouellet Dallaire, C., et al. (2019). Global hydro-environmental sub-basin and river reach characteristics at high spatial resolution. Scientific Data 6: 283. https://doi.org/10.1038/s41597-019-0300-6.',
  } : {
    id: 'hydrobasins',
    name: 'HydroBASINS (HydroSHEDS)',
    text: 'HydroBASINS Asia, levels 8 and 9 — basin polygons used for basin-based AOI selection, at a coarser or finer resolution respectively (Lehner and Grill, 2013, https://doi.org/10.1002/hyp.9740). Khola incorporates data from the HydroSHEDS version 1 database which is © World Wildlife Fund, Inc. (2006-2022) and has been used herein under license. WWF has not evaluated the data as altered and incorporated within Khola, and therefore gives no warranty regarding its accuracy, completeness, currency or suitability for any particular purpose. Portions of the HydroSHEDS v1 database incorporate data which are the intellectual property rights of © USGS (2006-2008), NASA (2000-2005), ESRI (1992-1998), CIAT (2004-2006), UNEP-WCMC (1993), WWF (2004), Commonwealth of Australia (2007), and Her Royal Majesty and the British Crown and are used under license. The HydroSHEDS v1 database and more information are available at https://www.hydrosheds.org.',
  },
  {
    id: 'nepal-boundary',
    name: 'Nepal administrative boundaries',
    text: 'OCHA/HDX "Nepal - Subnational Administrative Boundaries" (COD-AB), produced by Nepal’s Survey Department and the UN Resident Coordinator’s Office (data.humdata.org/dataset/cod-ab-npl) — used to refine basin support-status classification near the border, and as the source for district-based AOI selection (77 districts). Licensed CC BY-IGO (attribution required; commercial use and redistribution permitted).',
  },
]

// Methodology citations -- copied VERBATIM from backend/app/data/
// attribution.py's own METHODOLOGY_CITATIONS (the backend's single
// source of truth), same reasoning as SOURCE_ATTRIBUTIONS above. At
// explicit request, these are now shown ONLY here (CreditsSection.jsx,
// rendered by AboutModal -- the in-tool "info" button) and never on the
// landing page itself (LandingPage.jsx's own copy describes the same
// methods without a citation attached to the sentence). The paper is
// open access under CC BY 4.0. Also surfaced per-criterion through
// src/config/literature.js's REFERENCES, which the LiteratureModal
// already renders -- a second, independent "info button" path to the
// exact same reference_method citation, not a duplicate to reconcile.
export const METHODOLOGY_CITATIONS = [
  {
    id: 'ahp',
    name: 'Analytic Hierarchy Process (AHP)',
    text: 'Saaty, T. L. (1980). The Analytic Hierarchy Process: Planning, Priority Setting, Resource Allocation. McGraw-Hill, New York.',
  },
  {
    id: 'reference_method',
    name: 'Reference method',
    text: 'Parajuli, G., Neupane, S., Kunwar, S., Adhikari, R., & Acharya, T. D. (2023). A GIS-Based Evacuation Route Planning in Flood-Susceptible Area of Siraha Municipality, Nepal. ISPRS International Journal of Geo-Information, 12(7), 286. https://doi.org/10.3390/ijgi12070286',
  },
]

// Team credits: the 3 people who built this project. `photo` is an
// imported image, cropped to a head-and-shoulders square from the
// original photo each person sent (originals were full-body shots --
// cropped with Pillow so the circular avatar frame doesn't shrink the
// face to a speck). CreditsSection falls back to a plain initial-letter
// avatar for anyone without a `photo` set, so this list still works if
// a photo is ever removed.
//
// Photo-to-name assignment confirmed by the user (the initial send-order
// guess had it wrong -- the actual files under frontend/src/assets/team/
// were renamed to match, so these imports need no further mapping).

// Order matters here (both the landing page's own 3-across team-showcase
// grid and CreditsSection's own grid render in this exact order) --
// Bishesh Khanal specifically in the middle position, at explicit
// request, not first.
import { TEAM_CONTACTS } from './teamContacts'

export const TEAM_CREDITS = [
  { id: 1, name: 'Bishesh Khanal', ...TEAM_CONTACTS[1] },
  { id: 2, name: 'Aayush Roka', ...TEAM_CONTACTS[2] },
  { id: 3, name: 'Anuj Thapa', ...TEAM_CONTACTS[3] },
]
