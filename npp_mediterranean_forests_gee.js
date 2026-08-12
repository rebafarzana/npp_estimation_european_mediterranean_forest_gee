/*
=============================================================================
 Heatwave Impacts on Net Primary Productivity (NPP)
 in Mediterranean Open Forests — Google Earth Engine Script
 
 MSc Thesis: "Assessing Net Primary Productivity Responses to Climate
 Extreme Events in Mediterranean Open Forests Using Land Surface
 Temperature"
 Author: Reba Farzana
=============================================================================

 OVERVIEW
 --------
 Estimates monthly Net Primary Productivity (NPP) for three Mediterranean
 open-forest types (coniferous, deciduous, mixed) using a light-use-
 efficiency (LUE) model driven by Sentinel-2 vegetation indices and
 ERA5-Land climate reanalysis. Produces one GeoTIFF per month for the
 selected year.

 RUNNING THIS FOR MULTIPLE YEARS
 --------------------------------
 This script processes ONE YEAR at a time (set by the YEAR variable below).
 It is written this way on purpose: computing and exporting 12 months of
 Sentinel-2 composites at 10 m resolution for several years in a single
 script run is too heavy for Google Earth Engine and will time out or
 exceed memory/computation limits.

 To generate NPP for multiple years:
   1. Set YEAR to the year you want (e.g. 2016).
   2. Run the script — this queues up 12 monthly exports (Jan-Dec) in the
      Tasks tab.
   3. Start those 12 export tasks.
   4. Change YEAR to the next year and run the script again to queue the
      next 12 exports.
   5. Repeat for each year in your study period (e.g. 2016-2025).

 SCRIPT STRUCTURE
 -----------------
   1. Settings & constants (LUE parameters, BPLUT thresholds per forest type)
   2. Helper functions (cloud masking, VPD calculation, monthly climate)
   3. Forest type raster (coniferous / deciduous / mixed)
   4. Monthly Sentinel-2 NPP model (LUE-based)
   5. Preview (single month, for visualization on the Map)
   6. Exports (one monthly NPP raster per month, sharded GeoTIFF)

 DATA REQUIREMENTS
 ------------------
   - Forest-type polygons (coniferous / deciduous / mixed) as GEE assets
   - A bounding region geometry for the study area
=============================================================================
*/

// ============================================================
// 1. SETTINGS & CONSTANTS
// ============================================================

// >>> Set the year to process, then run the script. See "RUNNING THIS FOR
// >>> MULTIPLE YEARS" above — do one year per run.
var YEAR     = 2025;
var cloudMax = 10;

var region    = geometry5;          // study area FeatureCollection/geometry
var regionGeo = region.geometry();

Map.centerObject(region, 6);
Map.addLayer(region, {}, 'Study region');

// Export settings
var EXPORT_FOLDER = 'NPP_Monthly_' + YEAR;
var EXPORT_PREFIX = 'NPP_' + YEAR;
var EXPORT_CRS     = 'EPSG:3857';
var EXPORT_SCALE   = 10;
var shardPixels     = 8192;

// Preview settings
var PREVIEW_MONTH = 2;
var outputVis = {
  min: 0,
  max: 150,
  palette: ['#ff8c00', '#ffd27f', '#b8e186', '#006400']
};

// Light-use-efficiency (max LUE, kg C MJ-1 APAR) per forest type
var LUE_MAX = {
  Coniferous: 0.000962,
  Deciduous:  0.001268,
  Mixed:      0.001051
};

// Biome Parameter Look-Up Table (BPLUT) thresholds per forest type
var BPLUT = {
  Coniferous: { Tmin_min: -8.00, Tmin_max:  8.31, VPD_min:  650.0, VPD_max: 4600.0 },
  Deciduous:  { Tmin_min: -8.00, Tmin_max:  9.09, VPD_min:  800.0, VPD_max: 3100.0 },
  Mixed:      { Tmin_min: -7.00, Tmin_max:  9.50, VPD_min:  650.0, VPD_max: 3500.0 }
};

var PAR_FRACTION = 0.45;  // fraction of solar radiation that is PAR
var CUE = 0.45;           // carbon use efficiency (NPP = GPP x CUE)

var MONTH_NAMES = {
  1: 'January', 2: 'February', 3: 'March',     4: 'April',
  5: 'May',     6: 'June',     7: 'July',      8: 'August',
  9: 'September', 10: 'October', 11: 'November', 12: 'December'
};

// ============================================================
// 2. HELPER FUNCTIONS
// ============================================================

// Mask clouds/shadows/snow using the Sentinel-2 Scene Classification band
function maskS2SCL(img) {
  var scl = img.select('SCL');
  var mask = scl.neq(3)   // cloud shadow
    .and(scl.neq(8))      // cloud, medium probability
    .and(scl.neq(9))      // cloud, high probability
    .and(scl.neq(10))     // thin cirrus
    .and(scl.neq(11));    // snow/ice
  return img.updateMask(mask);
}

// Vapour Pressure Deficit (Pa) from air temperature and dew point (Tetens equation)
function vpdFromTandTd(Tk, Tdk) {
  var Tc  = Tk.subtract(273.15);
  var Tdc = Tdk.subtract(273.15);
  var es_kPa = Tc.multiply(17.27).divide(Tc.add(237.3)).exp().multiply(0.6108);
  var ea_kPa = Tdc.multiply(17.27).divide(Tdc.add(237.3)).exp().multiply(0.6108);
  return es_kPa.subtract(ea_kPa).clamp(0, 10).multiply(1000).rename('VPD');
}

// Monthly climate bundle from ERA5-Land: mean temperature, dew point,
// solar radiation, and mean daily minimum temperature
function getMonthlyClimateBundle(year, month) {
  var start = ee.Date.fromYMD(year, month, 1);
  var end   = start.advance(1, 'month');

  var monthly = ee.ImageCollection('ECMWF/ERA5_LAND/MONTHLY_AGGR')
    .filterDate(start, end)
    .first();

  var Tmean = monthly.select('temperature_2m').rename('Tmean_K');
  var Td    = monthly.select('dewpoint_temperature_2m').rename('Td_K');
  var solar = monthly.select('surface_solar_radiation_downwards_sum').rename('solar_J_m2_month');

  var TminMean = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR')
    .filterDate(start, end)
    .select('temperature_2m_min')
    .mean()
    .rename('Tmin_K');

  return TminMean.addBands(Tmean).addBands(Td).addBands(solar)
    .set('system:time_start', start.millis());
}

// ============================================================
// 3. FOREST TYPE RASTER (coniferous / deciduous / mixed)
// ============================================================
// codes: 1 = Coniferous, 2 = Deciduous, 3 = Mixed
// NOTE: replace ConiferousFC / DeciduousFC / MixedFC below with your own
// forest-type polygon assets (imported into the GEE script environment).

var forestFC = ee.FeatureCollection([])
  .merge(ee.FeatureCollection(ConiferousFC).map(function (f) { return f.set('code', 1); }))
  .merge(ee.FeatureCollection(DeciduousFC).map(function (f) { return f.set('code', 2); }))
  .merge(ee.FeatureCollection(MixedFC).map(function (f) { return f.set('code', 3); }));

var forestTypeBase = ee.Image().byte().paint(forestFC, 'code')
  .rename('forest_type')
  .clip(regionGeo);

// ============================================================
// 4. MONTHLY SENTINEL-2 NPP MODEL (light-use-efficiency)
// ============================================================

function makeMonthlyNPP(year, month) {
  var start = ee.Date.fromYMD(year, month, 1);
  var end   = start.advance(1, 'month');

  // Sentinel-2 monthly composite
  var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterBounds(regionGeo)
    .filterDate(start, end)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', cloudMax))
    .select(['B4', 'B8', 'SCL'])
    .map(maskS2SCL);

  var s2Med  = s2.median();
  var s2Proj = s2Med.select('B8').projection();

  // FAPAR from NDVI (linear approximation)
  var ndvi  = s2Med.normalizedDifference(['B8', 'B4']);
  var fapar = ndvi.multiply(1.164).subtract(0.143).clamp(0, 1);

  // Forest type raster resampled to Sentinel-2 projection
  var forestType = forestTypeBase
    .setDefaultProjection(s2Proj)
    .unmask(0)
    .toByte();

  // Per-pixel LUE and BPLUT threshold images, assigned by forest type
  var LUE = ee.Image(0)
    .where(forestType.eq(1), LUE_MAX.Coniferous)
    .where(forestType.eq(2), LUE_MAX.Deciduous)
    .where(forestType.eq(3), LUE_MAX.Mixed);

  var TminMin = ee.Image(0)
    .where(forestType.eq(1), BPLUT.Coniferous.Tmin_min)
    .where(forestType.eq(2), BPLUT.Deciduous.Tmin_min)
    .where(forestType.eq(3), BPLUT.Mixed.Tmin_min);

  var TminMax = ee.Image(0)
    .where(forestType.eq(1), BPLUT.Coniferous.Tmin_max)
    .where(forestType.eq(2), BPLUT.Deciduous.Tmin_max)
    .where(forestType.eq(3), BPLUT.Mixed.Tmin_max);

  var VPDMin = ee.Image(0)
    .where(forestType.eq(1), BPLUT.Coniferous.VPD_min)
    .where(forestType.eq(2), BPLUT.Deciduous.VPD_min)
    .where(forestType.eq(3), BPLUT.Mixed.VPD_min);

  var VPDMax = ee.Image(0)
    .where(forestType.eq(1), BPLUT.Coniferous.VPD_max)
    .where(forestType.eq(2), BPLUT.Deciduous.VPD_max)
    .where(forestType.eq(3), BPLUT.Mixed.VPD_max);

  // Monthly climate variables
  var climate = getMonthlyClimateBundle(year, month).resample('bilinear');

  var parMJ_month = climate.select('solar_J_m2_month')
    .multiply(PAR_FRACTION)
    .divide(1e6);                       // J -> MJ

  var TminC = climate.select('Tmin_K').subtract(273.15);

  var VPD = vpdFromTandTd(climate.select('Tmean_K'), climate.select('Td_K'));

  // Environmental scalars (0-1), per MOD17-style LUE model
  var TminS = TminC.subtract(TminMin)
    .divide(TminMax.subtract(TminMin))
    .clamp(0, 1);

  var VPDS = VPDMax.subtract(VPD)
    .divide(VPDMax.subtract(VPDMin))
    .clamp(0, 1);

  // APAR (MJ m-2 month-1)
  var APAR_month = parMJ_month.multiply(fapar);

  // GPP (kg C m-2 month-1)
  var GPP_month = APAR_month.multiply(LUE).multiply(TminS).multiply(VPDS);

  // NPP (g C m-2 month-1)
  var NPP_gC = GPP_month.multiply(CUE).multiply(1000).rename('NPP_gC_m2_month');

  return NPP_gC
    .updateMask(forestType.neq(0))
    .clip(regionGeo)
    .toFloat()
    .set({
      'system:time_start': start.millis(),
      'year_month': ee.Number(year).multiply(100).add(month)
    });
}

// ============================================================
// 5. PREVIEW (single month, for a visual sanity-check on the Map)
// ============================================================

var previewImg = makeMonthlyNPP(YEAR, PREVIEW_MONTH);
Map.addLayer(previewImg, outputVis, 'NPP preview: ' + MONTH_NAMES[PREVIEW_MONTH] + ' ' + YEAR);

// ============================================================
// 6. EXPORTS (one monthly NPP raster per month, sharded GeoTIFF)
// ============================================================

function exportMonth(month) {
  month = Number(month);
  var img = makeMonthlyNPP(YEAR, month);
  var monthName = MONTH_NAMES[month];
  var baseName = EXPORT_PREFIX + '_' + monthName;

  Export.image.toDrive({
    image: img.select('NPP_gC_m2_month'),
    description: baseName,
    fileNamePrefix: baseName,
    folder: EXPORT_FOLDER,
    region: regionGeo,
    crs: EXPORT_CRS,
    scale: EXPORT_SCALE,
    maxPixels: 1e13,
    fileFormat: 'GeoTIFF',
    fileDimensions: [shardPixels, shardPixels],
    skipEmptyTiles: true,
    formatOptions: { cloudOptimized: true }
  });
}

for (var m = 1; m <= 12; m++) {
  exportMonth(m);
}

print('Monthly NPP exports queued for year:', YEAR);
