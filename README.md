# Heatwave Impacts on Net Primary Productivity in Mediterranean Open Forests

Google Earth Engine (GEE) script developed for my MSc thesis (Erasmus Mundus GEM programme, University of Twente / Lund University):

**"Assessing Net Primary Productivity Responses to Climate Extreme Events in Mediterranean Open Forests Using Land Surface Temperature"**

## What this does

Estimates monthly Net Primary Productivity (NPP) for three Mediterranean open-forest types — coniferous, deciduous, and mixed — using a light-use-efficiency (LUE) model driven by:

- **Sentinel-2** surface reflectance (FAPAR from NDVI)
- **ERA5-Land** climate reanalysis (temperature, dew point, solar radiation)

The script exports one NPP raster (GeoTIFF, gC m⁻² month⁻¹) per month for a chosen year.

## Method summary

1. Forest-types built from coniferous/deciduous/mixed polygon.
2. FAPAR derived from Sentinel-2 NDVI; APAR computed from ERA5-Land solar radiation.
3. GPP estimated via a MOD17-style LUE model, scaled by minimum-temperature and vapour-pressure-deficit environmental stress scalars (per forest type, using BPLUT-style thresholds).
4. NPP = GPP x carbon-use efficiency (CUE).
5. Repeated for each month, exported as a separate raster.

## How to run it — one year at a time

This script processes **one year per run**. Computing and exporting 12 months of 10 m Sentinel-2 composites for several years in one go is too heavy for Earth Engine and will hit computation/time limits, so the script is deliberately scoped to a single `YEAR`.

To generate NPP for a full multi-year study period (e.g. 2016–2025):

1. Open the script in the GEE Code Editor and set `YEAR` (near the top) to the first year you want, e.g. `2016`.
2. Run the script. This queues 12 monthly export tasks (January–December) in the **Tasks** tab.
3. Start those 12 tasks (or run them via the Tasks panel / `batch` submit).
4. Change `YEAR` to the next year and run the script again to queue the next 12 exports.
5. Repeat steps 2–4 for every year in your study period.
6. You can also change the Preview months to visualize different months. 

Each year's outputs are written to their own Drive folder (`NPP_Monthly_<year>`) so runs don't overwrite each other.

## Data requirements

To run this script yourself, you'll need your own GEE assets for:
- Coniferous / deciduous / mixed forest-type polygons
- A bounding geometry for the study area

Update the placeholder asset references (`ConiferousFC`, `DeciduousFC`, `MixedFC`, `geometry5`) at the top of the script with your own asset paths.

## Outputs

- One monthly NPP raster (GeoTIFF, gC m⁻² month⁻¹) per month, per year run — sharded, cloud-optimized

## Related work

This analysis underlies:
- Farzana, R., Abdullah, H., Nyktas, P., & Neinavaz, E. *Heatwave Impacts on Net Primary Productivity in European Mediterranean Open Forests: A Satellite-Based Assessment Using Land Surface Temperature.* [Under review]
- Neinavaz, E., Farzana, R., Abdullah, H., & Nyktas, P. (2026). *Assessing Heatwave Impacts on Mediterranean Forest NPP Using Satellite LST: Linking Ecosystem Productivity to EBVs and ECVs* [Poster]. World Biodiversity Forum, Davos, Switzerland.

## Author

Reba Farzana — [LinkedIn](https://linkedin.com/in/reba-farzana)
