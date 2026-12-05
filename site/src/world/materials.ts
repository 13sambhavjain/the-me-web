// Shared materials. `glowify` lets instance/vertex colours above 1.0 become emissive, so one
// InstancedMesh can hold both normal parts and glowing ones (pins during boot, LEDs).

import { AdditiveBlending, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, type Material } from 'three';
import { PAL } from './palette';

export function glowify<T extends MeshStandardMaterial>(m: T, gain = 1): T {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  diffuseColor.rgb *= min( vColor.rgb, vec3( 1.0 ) );
  vec3 instGlow = max( vColor.rgb - vec3( 1.0 ), vec3( 0.0 ) ) * ${gain.toFixed(2)};
#else
  vec3 instGlow = vec3( 0.0 );
#endif
`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += instGlow;');
  };
  m.customProgramCacheKey = () => `glow${gain}`;
  return m;
}

export interface Mats {
  gold: MeshStandardMaterial;
  board: MeshStandardMaterial;
  boardEdge: MeshStandardMaterial;
  chip: MeshStandardMaterial;
  metal: MeshStandardMaterial;
  plastic: MeshStandardMaterial;
  pins: MeshStandardMaterial;
  led: MeshStandardMaterial;
  passive: MeshStandardMaterial;
  passiveMetal: MeshStandardMaterial;
  all: Material[];
}

export function makeMaterials(quality: 'high' | 'low'): Mats {
  const gold = new MeshStandardMaterial({ color: PAL.gold, metalness: 0.92, roughness: 0.34, envMapIntensity: 1.0 });
  gold.polygonOffset = true; gold.polygonOffsetFactor = -2; gold.polygonOffsetUnits = -2;
  const board = quality === 'high'
    ? new MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.32, envMapIntensity: 0.55 })
    : new MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0, envMapIntensity: 0.6 });
  const boardEdge = new MeshStandardMaterial({ color: 0x1b2019, roughness: 0.8, metalness: 0.05 });
  const chip = new MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.05, envMapIntensity: 0.6 });
  const metal = new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.9, envMapIntensity: 1.0 });
  const plastic = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.0, envMapIntensity: 0.5 });
  const pins = glowify(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.85, envMapIntensity: 1.0 }), 1.0);
  const led = glowify(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.0 }), 1.0);
  const passive = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05, envMapIntensity: 0.6 });
  const passiveMetal = new MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.85, envMapIntensity: 1.0 });
  return { gold, board, boardEdge, chip, metal, plastic, pins, led, passive, passiveMetal,
    all: [gold, board, boardEdge, chip, metal, plastic, pins, led, passive, passiveMetal] };
}

export function basicAdditive(color: number, map: MeshBasicMaterial['map'], opacity = 1): MeshBasicMaterial {
  return new MeshBasicMaterial({ color, map, transparent: true, opacity, depthWrite: false, blending: AdditiveBlending, toneMapped: true });
}
