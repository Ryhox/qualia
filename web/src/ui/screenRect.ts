import { PerspectiveCamera, Vector3 } from 'three';

export interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  depth: number;
}

const a = new Vector3();
const b = new Vector3();

/**
 * The box on screen (pixels) round something reaching from `foot` to `top`
 * with the given half width (metres), or null if it is behind the camera.
 */
export function screenRect(
  camera: PerspectiveCamera,
  foot: Vector3,
  top: Vector3,
  halfWidth: number,
  pad: number,
  width: number,
  height: number,
): ScreenRect | null {
  const depth = -a.copy(foot).applyMatrix4(camera.matrixWorldInverse).z;
  if (depth < camera.near) return null;
  const half = Math.max(12, (halfWidth * height) / (2 * Math.tan((camera.fov * Math.PI) / 360) * depth)) + pad;
  a.copy(foot).project(camera);
  b.copy(top).project(camera);
  const ax = (a.x / 2 + 0.5) * width;
  const bx = (b.x / 2 + 0.5) * width;
  const ay = (0.5 - a.y / 2) * height;
  const by = (0.5 - b.y / 2) * height;
  const y0 = Math.min(ay, by);
  return {
    x0: Math.min(ax, bx) - half,
    x1: Math.max(ax, bx) + half,
    y0: y0 - pad,
    y1: Math.max(ay, by, y0 + 20) + pad,
    depth,
  };
}
