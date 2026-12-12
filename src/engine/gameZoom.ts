// The game's pause-map zoom, calibrated on the F6 captures (work/vodka/capture-ui) by measuring
// metres per pixel (1080 lines) between labels of known position:
//   5.70 m/px  state + county labels   (bands 0.01..0.04 / ..0.045)
//   3.67 m/px  city labels              (0.05..0.1)
//   1.92, 1.55 m/px  district labels     (0.1..0.2)
// The label/blip bands (minimap config) read as linear magnification: zoom = K / (m/px), K in
// 0.192..0.228 from those captures; 0.21 is used. The captured scales are all 1.55 * 1.243^n
// (n = 0, 1, 3, 6): the game zooms in steps of x1.243.
import * as THREE from 'three';

const K = 0.21;
export const ZOOM_STEP = 1.243;
export const ZOOM_STEP_ANCHOR = 4750; // camera distance at 1.55 m/px, CAMERA_FOV 20 in 2D

const MIN_DISTANCE = 600;
const MAX_DISTANCE = 48000;
const FOV = 20;

const distanceOf = (zoomFactor: number) =>
  MAX_DISTANCE * Math.pow(MAX_DISTANCE / MIN_DISTANCE, -(zoomFactor - 0.04) / 1.16);

/** The game's normalised pause-map zoom for the app's zoomFactor. */
export const gameZoomNorm = (zoomFactor: number) => {
  const mpp1080 = (2 * distanceOf(zoomFactor) * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) / 1080;
  return K / mpp1080;
};

/** The zoom step distance n steps from `dist` (snapped to the game's step grid). */
export const steppedDistance = (dist: number, n: number) => {
  const k = Math.round(Math.log(dist / ZOOM_STEP_ANCHOR) / Math.log(ZOOM_STEP));
  return ZOOM_STEP_ANCHOR * Math.pow(ZOOM_STEP, k + n);
};
