/**
 * The East Sea.
 *
 * A near patch carries Gerstner swell and follows the camera on a snapped
 * grid; a flat far plane carries it to the horizon. Both share one material,
 * so the water colour is identical in the opening aerial and at the facade —
 * it comes from the same sky environment map either way.
 */

import * as THREE from 'three';
import { SEA, SHORE } from './config.js';

const NEAR_SIZE = 3400;
const NEAR_SEGMENTS = 460;
const SPACING = NEAR_SIZE / NEAR_SEGMENTS;

/* Four swell trains. Gentle: the brief calls for a calm sea.
 * [directionX, directionZ, wavelength, amplitude, steepness, speed] */
const WAVES = [
  [1.0, 0.08, 128, 0.48, 0.46, 0.95],
  [0.86, -0.5, 81, 0.27, 0.4, 1.05],
  [0.62, 0.78, 52, 0.14, 0.34, 1.2],
  [0.95, -0.3, 34, 0.075, 0.26, 1.4],
];

const GLSL_COMMON = /* glsl */ `
uniform float uTime;
uniform vec2  uCenter;
uniform float uFadeStart;
uniform float uFadeEnd;
uniform vec4  uWave0;
uniform vec4  uWave1;
uniform vec4  uWave2;
uniform vec4  uWave3;
uniform vec4  uWaveB0;
uniform vec4  uWaveB1;
uniform float uShoreX;
varying vec3  vWorldNormal;
varying vec2  vWorldXZ;
varying float vWaveFade;
varying float vCrest;
varying float vShoreT;

// uWaveN = (dirX, dirZ, wavelength, amplitude)
// uWaveBN packs (steepness, speed) pairs for waves 0..3
void gerstnerSum(vec2 p, float fade, out vec3 disp, out vec3 nrm) {
  disp = vec3(0.0);
  vec3 tangent = vec3(1.0, 0.0, 0.0);
  vec3 binormal = vec3(0.0, 0.0, 1.0);

  vec4 w[4];
  w[0] = uWave0; w[1] = uWave1; w[2] = uWave2; w[3] = uWave3;
  vec2 sp[4];
  sp[0] = uWaveB0.xy; sp[1] = uWaveB0.zw; sp[2] = uWaveB1.xy; sp[3] = uWaveB1.zw;

  for (int i = 0; i < 4; i++) {
    vec2 dir = normalize(w[i].xy);
    float wavelength = w[i].z;
    float amp = w[i].w * fade;
    float k = 6.28318530718 / wavelength;
    float c = sqrt(9.81 / k) * sp[i].y;
    float f = k * (dot(dir, p) - c * uTime);
    float q = sp[i].x / (k * max(amp, 0.0001) * 4.0);
    q = clamp(q, 0.0, 1.0);

    float sinF = sin(f);
    float cosF = cos(f);

    disp.x += q * amp * dir.x * cosF;
    disp.z += q * amp * dir.y * cosF;
    disp.y += amp * sinF;

    float wa = k * amp;
    tangent += vec3(
      -q * dir.x * dir.x * wa * sinF,
       dir.x * wa * cosF,
      -q * dir.x * dir.y * wa * sinF
    );
    binormal += vec3(
      -q * dir.x * dir.y * wa * sinF,
       dir.y * wa * cosF,
      -q * dir.y * dir.y * wa * sinF
    );
  }
  nrm = normalize(cross(binormal, tangent));
}
`;

const GLSL_RIPPLE = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float ripples(vec2 p, float t) {
  float s = 0.0;
  s += vnoise(p * 0.21 + vec2(t * 0.26, t * 0.05)) * 0.55;
  s += vnoise(p * 0.47 - vec2(t * 0.19, t * 0.31)) * 0.3;
  s += vnoise(p * 1.05 + vec2(-t * 0.42, t * 0.17)) * 0.15;
  return s;
}
`;

export class Ocean {
  constructor(scene) {
    this.scene = scene;
    this.uniforms = {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector2(0, 0) },
      uFadeStart: { value: 600 },
      uFadeEnd: { value: 1660 },
      uWave0: { value: new THREE.Vector4(WAVES[0][0], WAVES[0][1], WAVES[0][2], WAVES[0][3]) },
      uWave1: { value: new THREE.Vector4(WAVES[1][0], WAVES[1][1], WAVES[1][2], WAVES[1][3]) },
      uWave2: { value: new THREE.Vector4(WAVES[2][0], WAVES[2][1], WAVES[2][2], WAVES[2][3]) },
      uWave3: { value: new THREE.Vector4(WAVES[3][0], WAVES[3][1], WAVES[3][2], WAVES[3][3]) },
      uWaveB0: { value: new THREE.Vector4(WAVES[0][4], WAVES[0][5], WAVES[1][4], WAVES[1][5]) },
      uWaveB1: { value: new THREE.Vector4(WAVES[2][4], WAVES[2][5], WAVES[3][4], WAVES[3][5]) },
      uRipple: { value: 0.34 },
      uShoreX: { value: SHORE.waterline },
      uShoreTint: { value: new THREE.Color(SEA.shallow) },
      uFoamTint: { value: new THREE.Color(0xe8f0f2) },
      uWash: { value: 0 },
      uNight: { value: 0 },
    };

    this.material = this._makeMaterial(true);
    this.farMaterial = this._makeMaterial(false);

    const nearGeo = new THREE.PlaneGeometry(NEAR_SIZE, NEAR_SIZE, NEAR_SEGMENTS, NEAR_SEGMENTS);
    nearGeo.rotateX(-Math.PI / 2);
    this.near = new THREE.Mesh(nearGeo, this.material);
    this.near.frustumCulled = false;
    this.near.renderOrder = 0;
    scene.add(this.near);

    const farGeo = new THREE.PlaneGeometry(90000, 90000, 1, 1);
    farGeo.rotateX(-Math.PI / 2);
    this.far = new THREE.Mesh(farGeo, this.farMaterial);
    this.far.frustumCulled = false;
    this.far.renderOrder = -1;
    scene.add(this.far);
  }

  _makeMaterial(withWaves) {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(SEA.deep),
      roughness: 0.055,
      metalness: 0.0,
      envMapIntensity: 0.92,
    });
    // The far plane sits a little below the wave patch instead of fighting it
    // for the same depth: at 1.7 km the step is well under a pixel.
    if (!withWaves) {
      mat.customProgramCacheKey = () => 'ocean-far';
      return mat;
    }
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${GLSL_COMMON}`)
        .replace(
          '#include <beginnormal_vertex>',
          /* glsl */ `
          vec3 gDisp = vec3(0.0);
          vec3 gNrm = vec3(0.0, 1.0, 0.0);
          vec3 wp0 = (modelMatrix * vec4(position, 1.0)).xyz;
          float gFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, length(wp0.xz - uCenter));
          gerstnerSum(wp0.xz, gFade, gDisp, gNrm);
          vec3 objectNormal = gNrm;
          vWorldNormal = gNrm;
          vWaveFade = gFade;
          vCrest = gDisp.y;
          vWorldXZ = wp0.xz + gDisp.xz;
          vShoreT = 1.0 - smoothstep(uShoreX - 16.0, uShoreX + 42.0, vWorldXZ.x);
          `
        )
        .replace('#include <begin_vertex>', 'vec3 transformed = vec3(position) + gDisp;');

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${GLSL_COMMON}\n${GLSL_RIPPLE}\nuniform float uRipple;\nuniform vec3 uShoreTint;\nuniform vec3 uFoamTint;\nuniform float uWash;\nuniform float uNight;\nfloat gFoam;`)
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          #include <map_fragment>
          float viewDist = length(vViewPosition);
          // Shallows warm and lighten as the bed rises.
          diffuseColor.rgb = mix(diffuseColor.rgb, uShoreTint, vShoreT * 0.58);

          // Crest whitecaps, barely there on a calm sea.
          float crest = smoothstep(0.34, 0.74, vCrest) * vWaveFade;
          float crestNoise = ripples(vWorldXZ * 1.9, uTime * 0.6);
          float capFoam = crest * smoothstep(0.5, 0.86, crestNoise) * 0.3;

          // The wash: a band that runs up the sand and drains back.
          float shoreBand = 1.0 - smoothstep(2.0, 26.0, abs(vWorldXZ.x - (uShoreX - 9.0 + uWash * 11.0)));
          float lace = ripples(vec2(vWorldXZ.y * 0.34, vWorldXZ.x * 0.5) + vec2(uTime * 0.1, 0.0), uTime * 0.4);
          float washFoam = shoreBand * smoothstep(0.3, 0.66, lace) * 1.0;
          float inner = 1.0 - smoothstep(uShoreX - 26.0, uShoreX + 4.0, vWorldXZ.x);
          washFoam = max(washFoam, inner * 0.7 * smoothstep(0.26, 0.74, lace + 0.1));

          gFoam = clamp(capFoam + washFoam, 0.0, 1.0);
          gFoam *= 1.0 - smoothstep(700.0, 2000.0, viewDist);
          diffuseColor.rgb = mix(diffuseColor.rgb, uFoamTint * (0.35 + 0.65 * (1.0 - uNight * 0.55)), gFoam);
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          #include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.78, gFoam);
          roughnessFactor = mix(roughnessFactor, 0.14, vShoreT * 0.35);
          // Roughen with distance: once a wave is smaller than a pixel a
          // mirror surface turns into a field of flashing specks.
          roughnessFactor = mix(roughnessFactor, 0.3, smoothstep(140.0, 1400.0, length(vViewPosition)));
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          {
            vec3 wn = normalize(vWorldNormal);
            float atten = 1.0 - smoothstep(60.0, 620.0, length(vViewPosition));
            float e = 0.65;
            float h0 = ripples(vWorldXZ, uTime);
            float hx = ripples(vWorldXZ + vec2(e, 0.0), uTime);
            float hz = ripples(vWorldXZ + vec2(0.0, e), uTime);
            vec3 rn = vec3(-(hx - h0) / e, 1.0, -(hz - h0) / e);
            wn = normalize(wn + vec3(rn.x, 0.0, rn.z) * uRipple * atten * vWaveFade);
            normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
          }
          `
        );

      mat.userData.shader = shader;
    };
    mat.customProgramCacheKey = () => 'ocean-near';
    return mat;
  }

  /** @param {{nightFactor:number, horizonColor:THREE.Color, dayFactor:number}} sky */
  update(dt, camera, sky) {
    const u = this.uniforms;
    u.uTime.value += dt;
    u.uNight.value = sky.nightFactor;

    // A slow swell on the beach: roughly a 9 s period.
    u.uWash.value = Math.sin(u.uTime.value * 0.7) * 0.5 + 0.5;

    // Shallow tint follows the light so the sea never looks pasted on.
    const shallow = new THREE.Color(SEA.shallow)
      .lerp(sky.horizonColor, 0.35)
      .lerp(new THREE.Color(0x0a1420), sky.nightFactor * 0.75);
    u.uShoreTint.value.copy(shallow);
    u.uFoamTint.value.copy(new THREE.Color(0xe8f0f2))
      .lerp(sky.horizonColor, 0.3)
      .lerp(new THREE.Color(0x44536a), sky.nightFactor * 0.6);

    const deep = new THREE.Color(SEA.deep).lerp(new THREE.Color(0x03070d), sky.nightFactor * 0.8);
    this.material.color.copy(deep);
    this.farMaterial.color.copy(deep);
    const envI = 0.92 * (1 - sky.nightFactor * 0.1);
    this.material.envMapIntensity = envI;
    this.farMaterial.envMapIntensity = envI;

    // Keep the detailed patch under the camera, snapped so it does not swim.
    const cx = Math.round(camera.position.x / SPACING) * SPACING;
    const cz = Math.round(camera.position.z / SPACING) * SPACING;
    this.near.position.set(cx, 0, cz);
    u.uCenter.value.set(cx, cz);
    this.far.position.set(cx, -0.65, cz);
  }

  setEnvironment(tex) {
    this.material.envMap = tex;
    this.farMaterial.envMap = tex;
    this.material.needsUpdate = true;
    this.farMaterial.needsUpdate = true;
  }
}
