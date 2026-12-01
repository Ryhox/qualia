import { Mesh, PlaneGeometry } from 'three';
import { CARD_FRAME_GLSL, cardCell, cardMaterial, renderAtlas } from './drawnSprite';
import { SHEET, type Box, type Stroke } from './strokes';

export interface Wearable {
  mesh: Mesh;
  dispose(): void;
}

/** A hat is pulled this far (metres) toward the viewer in the depth test, so her head never hides it. */
const PULL = 0.5;

const FACE_VERT = /* glsl */ `
{
  float qPhase = 0.0;
  ${CARD_FRAME_GLSL}
}
`;

/** Turns round her head's own axis (wherever it leans) to the viewer. */
const HAT_VERT = /* glsl */ `
{
  vec3 qCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  vec2 qD = normalize(qCam.xz + vec2(0.0, 1e-4));
  transformed = vec3(qD.y * position.x, position.y, -qD.x * position.x);
  float qPhase = 0.0;
  ${CARD_FRAME_GLSL}
}
`;

const HAT_PROJECT = /* glsl */ `
#include <project_vertex>
{
  vec4 qNear = projectionMatrix * vec4(mvPosition.xyz * (1.0 - ${PULL.toFixed(2)} / max(length(mvPosition.xyz), 1.0)), 1.0);
  gl_Position.z = qNear.z / qNear.w * gl_Position.w;
}
`;

/**
 * A drawing to wear. `view` is the square of the model (bind pose) the sheet
 * showed; `surface` says how far out (z) it lies on the face.
 */
export function createWearable(
  strokes: Stroke[],
  box: Box,
  place: 'face' | 'hat',
  view: { size: number; left: number; top: number },
  surface: (x: number, y: number) => number,
): Wearable {
  const side = Math.max(box.w, box.h);
  const x = box.x - (side - box.w) / 2;
  const y = box.y - (side - box.h) / 2;
  const texture = renderAtlas(strokes, x, y, side);
  // the whole cell (its margin included) in model units
  const cell = cardCell(x, y, side);
  const unit = view.size / SHEET;
  const cardSide = cell.side * unit;
  const left = view.left + cell.x * unit;
  const top = view.top - cell.y * unit;

  const geo = new PlaneGeometry(cardSide, cardSide, place === 'face' ? 32 : 1, place === 'face' ? 32 : 1);
  geo.translate(left + cardSide / 2, top - cardSide / 2, 0);
  const pos = geo.getAttribute('position');
  const normal = geo.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    if (place === 'face') pos.setZ(i, surface(pos.getX(i), pos.getY(i)));
    normal.setXYZ(i, 0, 1, 0);
  }

  const material = cardMaterial(texture, { vertexChunk: place === 'face' ? FACE_VERT : HAT_VERT });
  if (place === 'hat') {
    const compile = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', HAT_PROJECT);
    };
    const key = material.customProgramCacheKey.bind(material);
    material.customProgramCacheKey = () => `hat-${key()}`;
  }
  const mesh = new Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return {
    mesh,
    dispose: () => {
      geo.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
