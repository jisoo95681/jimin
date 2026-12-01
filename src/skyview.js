/**
 * The view through a window: a gradient sky, a sea, a sun and its road on the
 * water — all driven by the same sky state as the exterior, so the light
 * indoors always agrees with the light outside.
 */

import * as THREE from 'three';
import { clamp, lerp } from './anim.js';

const vert = /* glsl */ `
varying vec2 vUv2;
void main() {
  vUv2 = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const frag = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSea;
uniform vec3 uSun;
uniform float uHorizonY;
uniform float uSunX;
uniform float uSunY;
uniform float uNight;
uniform float uTime;
uniform float uStars;
varying vec2 vUv2;

float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }

void main() {
  float y = vUv2.y;
  vec3 col;
  if (y > uHorizonY) {
    float t = (y - uHorizonY) / max(1.0 - uHorizonY, 0.001);
    col = mix(uHorizon, uZenith, pow(clamp(t, 0.0, 1.0), 0.72));
    vec2 d = vec2((vUv2.x - uSunX) * 2.0, y - uSunY);
    float glow = exp(-dot(d, d) * 22.0);
    float disc = smoothstep(0.015, 0.004, length(d));
    col += uSun * (glow * 0.5 + disc * 2.0);
    if (uStars > 0.001) {
      vec2 g = floor(vUv2 * vec2(420.0, 260.0));
      float s = hash(g);
      float star = step(0.9965, s) * (0.5 + 0.5 * sin(uTime * 1.3 + s * 40.0));
      col += vec3(0.85, 0.9, 1.0) * star * uStars * 1.4;
    }
  } else {
    float t = y / max(uHorizonY, 0.001);
    col = mix(uSea * 0.5, mix(uSea, uHorizon, 0.5), pow(clamp(t, 0.0, 1.0), 0.55));
    float band = sin(y * 150.0 + uTime * 0.6 + hash(vec2(floor(y * 150.0), 1.0)) * 6.0);
    col += uHorizon * 0.022 * band * smoothstep(0.0, uHorizonY, y);
    float road = exp(-pow((vUv2.x - uSunX) * 6.5, 2.0));
    col += uSun * road * 0.3 * (1.0 - uNight) * smoothstep(0.0, uHorizonY, y);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

export function makeSkyView() {
  const uniforms = {
    uZenith: { value: new THREE.Color(0x4f7fb5) },
    uHorizon: { value: new THREE.Color(0x9fb6c6) },
    uSea: { value: new THREE.Color(0x16384a) },
    uSun: { value: new THREE.Color(0xffd6a8) },
    uHorizonY: { value: 0.5 },
    uSunX: { value: 0.5 },
    uSunY: { value: 0.72 },
    uNight: { value: 0 },
    uStars: { value: 0 },
    uTime: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: vert, fragmentShader: frag, depthWrite: false, fog: false,
  });
  return { material, uniforms };
}

/** Push the current sky state into a sky-view material. */
export function syncSkyView(uniforms, sky, dt, { facingEast = true, horizonY = 0.5 } = {}) {
  uniforms.uTime.value += dt;
  // These are drawn into the HDR buffer and tone-mapped with everything else,
  // so they take radiance, not the already-tone-mapped tint.
  uniforms.uZenith.value.copy(sky.zenithRadiance);
  uniforms.uHorizon.value.copy(sky.horizonRadiance);
  uniforms.uSea.value.copy(sky.horizonRadiance).multiplyScalar(0.4)
    .lerp(new THREE.Color(0x04101a), 0.55 + sky.nightFactor * 0.3);
  uniforms.uSun.value.copy(sky.sunColor).multiplyScalar(lerp(0.45, 1.5, sky.dayFactor));
  uniforms.uNight.value = sky.nightFactor;
  uniforms.uStars.value = sky.nightFactor;
  uniforms.uHorizonY.value = horizonY;
  uniforms.uSunY.value = horizonY + clamp(sky.sunAltitudeDeg / 110, -0.07, 0.42);
  // Azimuth 90 deg is due east, straight out of an ocean-facing window.
  const rel = facingEast ? sky.sunAzimuthDeg - 90 : sky.sunAzimuthDeg - 270;
  uniforms.uSunX.value = 0.5 + clamp(rel / 190, -0.46, 0.46);
}
