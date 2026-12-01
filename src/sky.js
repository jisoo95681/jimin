/**
 * Atmosphere: sky dome, night, stars, clouds, snow, sun lighting and the
 * image-based lighting every surface in the scene reflects.
 *
 * Everything is a continuous function of the real solar altitude at Gangneung,
 * so the hour-to-hour change is a smooth ramp with no steps.
 */

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { LOCATION } from './config.js';
import { renderInstant, solarPosition, toWorldDirection, isWinter, kstParts } from './time.js';
import { clamp, lerp, smoothstep, damp } from './anim.js';
import { cloudSprite, dotSprite } from './textures.js';

const SKY_RADIUS = 45000;

/* Colour ramps, authored against the Preetham output so the artificial parts
 * (night dome, sun light) meet it without a seam. */
const SUN_RAMP = [
  { alt: -6, color: 0x2a1c2e, intensity: 0.0 },
  { alt: -2, color: 0x7a3a2a, intensity: 0.12 },
  { alt: 0.5, color: 0xff7a35, intensity: 0.9 },
  { alt: 3, color: 0xff9c52, intensity: 1.9 },
  { alt: 8, color: 0xffba7a, intensity: 2.9 },
  { alt: 18, color: 0xffdcb4, intensity: 3.6 },
  { alt: 40, color: 0xfff2e2, intensity: 4.1 },
  { alt: 80, color: 0xfffaf2, intensity: 4.3 },
];

/* Exposure target. Calibrated so a clear noon sky lands near 0.5, which is
 * where the hand-authored light rig was built. */
const EXPOSURE_K = 0.515;

const luminance = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** ACES filmic curve, matching the renderer, so tints land in 0..1. */
function acesChannel(x) {
  const a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return Math.min(1, Math.max(0, (x * (a * x + b)) / (x * (c * x + d) + e)));
}
function toDisplay(color, exposure) {
  color.setRGB(
    acesChannel(color.r * exposure),
    acesChannel(color.g * exposure),
    acesChannel(color.b * exposure)
  );
  return color;
}

function sampleRamp(ramp, alt) {
  if (alt <= ramp[0].alt) return { color: new THREE.Color(ramp[0].color), intensity: ramp[0].intensity };
  for (let i = 1; i < ramp.length; i++) {
    if (alt <= ramp[i].alt) {
      const a = ramp[i - 1], b = ramp[i];
      const t = (alt - a.alt) / (b.alt - a.alt);
      const color = new THREE.Color(a.color).lerp(new THREE.Color(b.color), t);
      return { color, intensity: lerp(a.intensity, b.intensity, t) };
    }
  }
  const last = ramp[ramp.length - 1];
  return { color: new THREE.Color(last.color), intensity: last.intensity };
}

/* ------------------------------------------------------------------ *
 * Night dome — deep sky with a little airglow near the horizon and a
 * residual warm band where the sun has just gone down.
 * ------------------------------------------------------------------ */

const nightVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w; // always at the far plane
}
`;

const nightFrag = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uSunDir;
uniform float uOpacity;
uniform float uGlowStrength;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -1.0, 1.0);
  float t = pow(clamp(h * 0.5 + 0.5, 0.0, 1.0), 0.75);
  vec3 col = mix(uHorizon, uZenith, smoothstep(0.46, 0.92, t));

  // residual twilight band on the sun's side of the sky
  vec3 sd = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
  float side = clamp(dot(normalize(vec3(d.x, 0.0, d.z)), sd), 0.0, 1.0);
  float lowBand = exp(-pow(max(h, 0.0) * 9.0, 1.6));
  col += uGlow * pow(side, 2.4) * lowBand * uGlowStrength;

  // faint airglow just above the sea line
  col += uHorizon * 0.22 * exp(-pow(max(h, 0.0) * 22.0, 1.3));

  gl_FragColor = vec4(col, uOpacity);
}
`;

/* ------------------------------------------------------------------ *
 * Stars
 * ------------------------------------------------------------------ */

const starVert = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute vec3 aTint;
uniform float uTime;
uniform float uPixelRatio;
varying float vAlpha;
varying vec3 vTint;
void main() {
  vTint = aTint;
  float tw = 0.78 + 0.22 * sin(uTime * 1.6 + aPhase * 12.0) * sin(uTime * 0.7 + aPhase * 4.0);
  vAlpha = tw;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w;
  gl_PointSize = aSize * uPixelRatio * tw;
}
`;

const starFrag = /* glsl */ `
uniform float uOpacity;
varying float vAlpha;
varying vec3 vTint;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float r = length(p);
  float core = 1.0 - smoothstep(0.0, 0.5, r);
  float glow = 1.0 - smoothstep(0.12, 0.5, r);
  float a = (core * 0.75 + glow * 0.45) * vAlpha * uOpacity;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vTint * (0.6 + core), a);
}
`;

export class Atmosphere {
  /**
   * @param {THREE.Scene} scene main world scene
   * @param {THREE.WebGLRenderer} renderer
   */
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.state = {
      date: new Date(),
      sunDir: new THREE.Vector3(1, 0.2, 0),
      sunAltitudeDeg: 20,
      sunAzimuthDeg: 110,
      dayFactor: 1,
      nightFactor: 0,
      twilight: 0,
      sunColor: new THREE.Color(0xffffff),
      sunIntensity: 3,
      /** Raw linear radiance at the horizon — the right value for fog. */
      horizonRadiance: new THREE.Color(0x9fb6c6),
      zenithRadiance: new THREE.Color(0x4f7fb5),
      /** The same light after exposure and tone mapping, for tinting surfaces. */
      horizonColor: new THREE.Color(0x9fb6c6),
      zenithColor: new THREE.Color(0x4f7fb5),
      exposure: 0.5,
      /** Keeps lamps and lit windows steady on screen as exposure moves. */
      exposureComp: 1,
      snowfall: 0,
      kst: kstParts(new Date()),
    };

    this._buildSky();
    this._buildNight();
    this._buildStars();
    this._buildClouds();
    this._buildSnow();
    this._buildLights();
    this._buildEnvProbe();

    this._envAccum = 99;
    this._lastEnvAlt = -999;
    this._snowTarget = 0;
    this._snowClock = 50 + Math.random() * 180;
    this._snowEpisodeEnds = 0;
    this._time = 0;
  }

  /* ---------------- construction ---------------- */

  _buildSky() {
    this.sky = new Sky();
    this.sky.scale.setScalar(SKY_RADIUS);
    this.sky.renderOrder = -4;
    this.scene.add(this.sky);

    // A second, identical dome used only to bake the environment map.
    this.envScene = new THREE.Scene();
    this.envSky = new Sky();
    this.envSky.scale.setScalar(SKY_RADIUS);
    this.envSky.renderOrder = -4;
    this.envScene.add(this.envSky);
  }

  _buildNight() {
    this.nightUniforms = {
      uZenith: { value: new THREE.Color(0x040710) },
      uHorizon: { value: new THREE.Color(0x0d1a2c) },
      uGlow: { value: new THREE.Color(0x3a2238) },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uOpacity: { value: 0 },
      uGlowStrength: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.nightUniforms,
      vertexShader: nightVert,
      fragmentShader: nightFrag,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.night = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat);
    this.night.scale.setScalar(SKY_RADIUS * 0.9);
    this.night.renderOrder = -3;
    this.night.frustumCulled = false;
    this.scene.add(this.night);

    // mirror into the env scene
    this.envNight = this.night.clone();
    this.envNight.material = mat;
    this.envNight.renderOrder = -3;
    this.envScene.add(this.envNight);
  }

  _buildStars() {
    const COUNT = 900;
    const pos = new Float32Array(COUNT * 3);
    const size = new Float32Array(COUNT);
    const phase = new Float32Array(COUNT);
    const tint = new Float32Array(COUNT * 3);
    const R = SKY_RADIUS * 0.85;
    for (let i = 0; i < COUNT; i++) {
      // Favour the upper hemisphere; nothing below the sea line.
      const u = Math.random();
      const y = Math.pow(u, 0.62);
      const phi = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      pos[i * 3] = Math.cos(phi) * r * R;
      pos[i * 3 + 1] = y * R;
      pos[i * 3 + 2] = Math.sin(phi) * r * R;
      // A handful bright, most faint.
      const mag = Math.pow(Math.random(), 3.1);
      size[i] = 1.0 + mag * 4.0;
      phase[i] = Math.random();
      const warm = Math.random();
      const c = new THREE.Color().setHSL(warm > 0.72 ? 0.09 : 0.58, 0.28 * Math.random(), 0.85);
      tint[i * 3] = c.r; tint[i * 3 + 1] = c.g; tint[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    geo.setAttribute('aTint', new THREE.BufferAttribute(tint, 3));

    this.starUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.starUniforms,
      vertexShader: starVert,
      fragmentShader: starFrag,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.stars = new THREE.Points(geo, mat);
    this.stars.renderOrder = -2;
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
  }

  _buildClouds() {
    this.clouds = new THREE.Group();
    this.cloudItems = [];
    const COUNT = 12;
    for (let i = 0; i < COUNT; i++) {
      const tex = cloudSprite(i % 5);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        opacity: 0.0,
        // Fogged like everything else: unfogged cloud at 10 km reads as a
        // white sheet laid over the whole frame.
        fog: true,
        side: THREE.DoubleSide,
      });
      const w = 1100 + Math.random() * 1900;
      const h = w * (0.32 + Math.random() * 0.12);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.userData = {
        baseOpacity: 0.3 + Math.random() * 0.32,
        drift: 3.5 + Math.random() * 3,
        band: i % 3,
      };
      this._placeCloud(m, true);
      this.clouds.add(m);
      this.cloudItems.push(m);
    }
    this.scene.add(this.clouds);
  }

  /**
   * Clouds live on a far annulus. Billboarded towards the viewer, one parked
   * near the camera fills half the frame with grey, so none is allowed close.
   */
  _placeCloud(m, initial) {
    // Near enough that fog still has colour, far enough to sit low in frame:
    // the top of the view is only about 16 degrees above horizontal.
    const R_MIN = 4200, R_MAX = 9000;
    const r = initial
      ? R_MIN + Math.random() * (R_MAX - R_MIN)
      : R_MAX - Math.random() * 900;
    const a = Math.random() * Math.PI * 2;
    m.position.set(
      Math.cos(a) * r,
      [1000, 1500, 2100][m.userData.band] + (Math.random() - 0.5) * 260,
      Math.sin(a) * r
    );
  }

  _buildSnow() {
    const COUNT = 2400;
    const pos = new Float32Array(COUNT * 3);
    const vel = new Float32Array(COUNT * 3);
    const scale = new Float32Array(COUNT);
    this.snowSpan = { x: 460, y: 190, z: 460 };
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.snowSpan.x;
      pos[i * 3 + 1] = Math.random() * this.snowSpan.y;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this.snowSpan.z;
      vel[i * 3] = (Math.random() - 0.5) * 0.9;
      vel[i * 3 + 1] = -(1.1 + Math.random() * 1.5);
      vel[i * 3 + 2] = (Math.random() - 0.5) * 0.9;
      scale[i] = 0.45 + Math.random() * 0.95;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.snowVel = vel;
    this.snowScale = scale;
    const mat = new THREE.PointsMaterial({
      map: dotSprite(0.5),
      size: 0.52,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      sizeAttenuation: true,
      color: 0xffffff,
      fog: false,
    });
    this.snow = new THREE.Points(geo, mat);
    this.snow.frustumCulled = false;
    this.snow.visible = false;
    this.scene.add(this.snow);
  }

  _buildLights() {
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const d = 130;
    const cam = this.sun.shadow.camera;
    cam.left = -d; cam.right = d; cam.top = d; cam.bottom = -d;
    cam.near = 60; cam.far = 760;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.4;
    this.sunTarget = new THREE.Object3D();
    this.sunTarget.position.set(-10, 24, 0);
    this.sun.target = this.sunTarget;
    this.scene.add(this.sun, this.sunTarget);

    this.hemi = new THREE.HemisphereLight(0x9fc0dd, 0x33404a, 0.5);
    this.scene.add(this.hemi);
  }

  _buildEnvProbe() {
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    this.envRT = null;

    // 8x8 probe used to read the true horizon radiance for fog and sea tint.
    // Two targets so both directions can be read back at once without one
    // overwriting the other while its read is still in flight.
    const rt = () => new THREE.WebGLRenderTarget(8, 8, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
    });
    this.probeRT = [rt(), rt()];
    this.probeCam = new THREE.PerspectiveCamera(40, 1, 1, SKY_RADIUS * 2);
    this.probeBuf = [new Uint16Array(8 * 8 * 4), new Uint16Array(8 * 8 * 4)];
    this._probing = false;
    this.targetHorizon = new THREE.Color(0x9fb6c6);
    this.targetZenith = new THREE.Color(0x4f7fb5);
  }

  /* ---------------- per-frame ---------------- */

  update(dt, camera) {
    this._time += dt;
    const now = renderInstant();
    const sol = solarPosition(now, LOCATION.lat, LOCATION.lon);
    const st = this.state;

    st.date = now;
    st.kst = kstParts(now);
    st.sunAltitudeDeg = sol.altitudeDeg;
    st.sunAzimuthDeg = (sol.azimuth * 180) / Math.PI;
    toWorldDirection(sol.azimuth, sol.altitude, st.sunDir);
    st.sunDir.normalize();

    const alt = sol.altitudeDeg;
    st.dayFactor = smoothstep(-6, 4, alt);
    st.nightFactor = 1 - smoothstep(-13, -3.5, alt);
    st.twilight = smoothstep(-9, 0, alt) * (1 - smoothstep(0, 9, alt));

    this._updateSky(alt, st);
    this._updateNight(st);
    this._updateStars(dt, st);
    this._updateClouds(dt, st, camera);
    this._updateSnow(dt, st, camera);
    this._updateEnv(dt, camera, st);
    this._updateLights(st);

    return st;
  }

  _updateSky(alt, st) {
    // Preetham breaks well below the horizon; hold the dome at -6 deg and let
    // the night dome take over from there.
    const skyAlt = Math.max(alt, -6.0);
    const dir = new THREE.Vector3();
    toWorldDirection(
      (st.sunAzimuthDeg * Math.PI) / 180,
      (skyAlt * Math.PI) / 180,
      dir
    );

    const twilight = st.twilight;
    const u = this.sky.material.uniforms;
    u.turbidity.value = lerp(2.0, 4.1, twilight);
    u.rayleigh.value = lerp(1.75, 3.1, twilight) * lerp(1, 0.55, st.nightFactor);
    u.mieCoefficient.value = lerp(0.0045, 0.009, twilight);
    u.mieDirectionalG.value = lerp(0.79, 0.872, twilight);
    u.sunPosition.value.copy(dir);

    const eu = this.envSky.material.uniforms;
    eu.turbidity.value = u.turbidity.value;
    eu.rayleigh.value = u.rayleigh.value;
    eu.mieCoefficient.value = u.mieCoefficient.value;
    eu.mieDirectionalG.value = u.mieDirectionalG.value;
    eu.sunPosition.value.copy(u.sunPosition.value);

  }

  _updateNight(st) {
    const n = this.nightUniforms;
    n.uOpacity.value = st.nightFactor;
    n.uSunDir.value.copy(st.sunDir);
    // Brightest just after the sun goes under, gone by full dark.
    n.uGlowStrength.value = smoothstep(-20, -8, st.sunAltitudeDeg);
    this.night.visible = st.nightFactor > 0.002;
    this.envNight.visible = this.night.visible;
  }

  _updateStars(dt, st) {
    this.starUniforms.uTime.value = this._time;
    const target = Math.pow(st.nightFactor, 1.35);
    this.starUniforms.uOpacity.value = damp(this.starUniforms.uOpacity.value, target, 2.2, dt);
    this.stars.visible = this.starUniforms.uOpacity.value > 0.004;
  }

  _updateClouds(dt, st, camera) {
    // Clouds take the sun's colour: white by day, warm at the edges of the day,
    // and barely visible at night.
    const lit = new THREE.Color().copy(st.sunColor).lerp(new THREE.Color(0xffffff), 0.45);
    const dayTint = new THREE.Color(0xf7f8fa);
    const nightTint = new THREE.Color(0x2a3444);
    const tint = new THREE.Color()
      .copy(dayTint)
      .lerp(lit, st.twilight * 0.85)
      .lerp(nightTint, st.nightFactor * 0.88);

    for (const c of this.cloudItems) {
      c.position.x -= c.userData.drift * dt;
      if (Math.hypot(c.position.x, c.position.z) > 10500) this._placeCloud(c, false);
      if (camera) {
        c.rotation.set(0, Math.atan2(
          camera.position.x - c.position.x,
          camera.position.z - c.position.z
        ), 0);
      }
      c.material.color.copy(tint);
      const target = c.userData.baseOpacity * lerp(0.42, 1, st.dayFactor) * lerp(1, 0.55, st.nightFactor);
      c.material.opacity = damp(c.material.opacity, target, 1.2, dt);
    }
  }

  _updateSnow(dt, st, camera) {
    const winter = isWinter(st.date);
    if (!winter) {
      st.snowfall = damp(st.snowfall, 0, 1.5, dt);
      this.snow.visible = st.snowfall > 0.01;
      this.snow.material.opacity = st.snowfall * 0.85;
      return;
    }

    // Intermittent flurries: on for 35-80s, off for 90-210s.
    this._snowClock -= dt;
    if (this._snowClock <= 0) {
      if (this._snowTarget > 0.1) {
        this._snowTarget = 0;
        this._snowClock = 200 + Math.random() * 260;
      } else {
        this._snowTarget = 0.5 + Math.random() * 0.45;
        this._snowClock = 28 + Math.random() * 38;
      }
    }
    st.snowfall = damp(st.snowfall, this._snowTarget, 0.35, dt);

    this.snow.visible = st.snowfall > 0.012;
    if (!this.snow.visible) return;

    this.snow.material.opacity = st.snowfall * 0.8;
    this.snow.material.color.setRGB(1, 1, 1).multiplyScalar(lerp(0.55, 1, st.dayFactor));

    // Keep the volume centred on the camera.
    if (camera) {
      this.snow.position.set(camera.position.x, 0, camera.position.z);
    }
    const p = this.snow.geometry.attributes.position.array;
    const v = this.snowVel;
    const span = this.snowSpan;
    const sway = Math.sin(this._time * 0.45) * 0.6;
    for (let i = 0; i < p.length; i += 3) {
      p[i] += (v[i] + sway) * dt * 2.2;
      p[i + 1] += v[i + 1] * dt * 2.2;
      p[i + 2] += v[i + 2] * dt * 2.2;
      if (p[i + 1] < -12) {
        p[i] = (Math.random() - 0.5) * span.x;
        p[i + 1] = span.y;
        p[i + 2] = (Math.random() - 0.5) * span.z;
      }
    }
    this.snow.geometry.attributes.position.needsUpdate = true;
  }

  _updateLights(st) {
    const { color, intensity } = sampleRamp(SUN_RAMP, st.sunAltitudeDeg);
    st.sunColor.copy(color);
    st.sunIntensity = intensity;

    this.sun.color.copy(color);
    this.sun.intensity = intensity * st.exposureComp;
    this.sun.position.copy(st.sunDir).multiplyScalar(400).add(this.sunTarget.position);
    this.sun.visible = intensity > 0.01;

    // Ambient: blue sky bounce by day, sea-dark at night.
    const skyAmb = new THREE.Color(0x9fc0dd).lerp(new THREE.Color(0xffc49a), st.twilight * 0.6);
    this.hemi.color.copy(skyAmb).lerp(new THREE.Color(0x101a2c), st.nightFactor);
    this.hemi.groundColor.set(0x2e3840).lerp(new THREE.Color(0x090d14), st.nightFactor);
    this.hemi.intensity = (lerp(0.1, 0.62, st.dayFactor) + st.nightFactor * 0.06) * st.exposureComp;
  }

  _updateEnv(dt, camera, st) {
    this._envAccum += dt;
    this._probeAccum = (this._probeAccum ?? 99) + dt;

    // Baking the environment map is the single most expensive thing here, and
    // the sun barely moves, so it runs rarely.
    const moved = Math.abs(st.sunAltitudeDeg - this._lastEnvAlt) > 0.4;
    if (!this.envRT || (this._envAccum > 4 && moved) || this._envAccum > 30) {
      this._envAccum = 0;
      this._lastEnvAlt = st.sunAltitudeDeg;
      const prev = this.envRT;
      this.envRT = this.pmrem.fromScene(this.envScene, 0.0, 10, SKY_RADIUS * 1.5);
      if (prev) prev.dispose();
      this.scene.environment = this.envRT.texture;
      this.onEnvironment?.(this.envRT.texture);
    }

    if (this._probeAccum > 1.5 && !this._probing) {
      this._probeAccum = 0;
      this._probeHorizon(camera, st);
    }

    // Every frame, ease towards whatever the probe last measured. Reading the
    // values straight through made the light and the water step once a second.
    const lambda = this._probeSeen ? 1.6 : 60;
    st.horizonRadiance.lerp(this.targetHorizon, 1 - Math.exp(-lambda * dt));
    st.zenithRadiance.lerp(this.targetZenith, 1 - Math.exp(-lambda * dt));

    const key = Math.max(
      0.5 * luminance(st.horizonRadiance) + 0.5 * luminance(st.zenithRadiance),
      1e-5
    );
    st.exposure = clamp(EXPOSURE_K / Math.pow(key, 0.75), 0.3, 6);
    st.exposureComp = Math.pow(0.5 / st.exposure, 0.75);

    st.horizonColor.copy(st.horizonRadiance);
    toDisplay(st.horizonColor, st.exposure);
    st.zenithColor.copy(st.zenithRadiance);
    toDisplay(st.zenithColor, st.exposure);

    this.onHorizon?.(st);
  }

  /**
   * Measure the sky in two directions. The read back is asynchronous: pulling
   * pixels synchronously stalls the GPU, which showed up as the waves and the
   * light hitching about once a second.
   */
  _probeHorizon(camera, st) {
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();

    // Look where the camera looks, so fog matches the sky it sits in front of.
    const fwd = new THREE.Vector3();
    if (camera) camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(1, 0, 0);
    fwd.normalize();

    this.probeCam.position.set(0, 2, 0);
    this.probeCam.lookAt(fwd.x * 1000, 10, fwd.z * 1000);
    this.probeCam.updateMatrixWorld();
    r.setRenderTarget(this.probeRT[0]);
    r.render(this.envScene, this.probeCam);

    this.probeCam.lookAt(0, 1000, 0);
    this.probeCam.updateMatrixWorld();
    r.setRenderTarget(this.probeRT[1]);
    r.render(this.envScene, this.probeCam);
    r.setRenderTarget(prevTarget);

    const night = st.nightFactor;
    this._probing = true;

    const commit = () => {
      const avg = (buf) => {
        let a = 0, b = 0, c = 0;
        for (let i = 0; i < 64; i++) {
          a += THREE.DataUtils.fromHalfFloat(buf[i * 4]);
          b += THREE.DataUtils.fromHalfFloat(buf[i * 4 + 1]);
          c += THREE.DataUtils.fromHalfFloat(buf[i * 4 + 2]);
        }
        return new THREE.Color(a / 64, b / 64, c / 64);
      };
      // Below the horizon the dome gives almost nothing; floor both with the
      // night colours so neither collapses to pure black.
      this.targetHorizon.copy(avg(this.probeBuf[0])).lerp(new THREE.Color(0x101e33), night * 0.9);
      this.targetZenith.copy(avg(this.probeBuf[1])).lerp(new THREE.Color(0x060b18), night * 0.92);
      // The first reading replaces the placeholder outright; easing from a
      // daytime default would open the scene on the wrong exposure.
      if (!this._probeSeen) {
        st.horizonRadiance.copy(this.targetHorizon);
        st.zenithRadiance.copy(this.targetZenith);
      }
      this._probeSeen = true;
    };

    const readSync = () => {
      r.readRenderTargetPixels(this.probeRT[0], 0, 0, 8, 8, this.probeBuf[0]);
      r.readRenderTargetPixels(this.probeRT[1], 0, 0, 8, 8, this.probeBuf[1]);
      commit();
    };

    // Async where the platform supports it for half-float targets; where it
    // does not, the promise rejects and the probe silently never updated —
    // which left night exposed like day. Fall back to a synchronous read,
    // which on an 8x8 target is a negligible stall.
    if (this._syncProbe || !r.readRenderTargetPixelsAsync) {
      try { readSync(); } catch (e) { /* keep last values */ }
      this._probing = false;
      return;
    }

    Promise.all([
      r.readRenderTargetPixelsAsync(this.probeRT[0], 0, 0, 8, 8, this.probeBuf[0]),
      r.readRenderTargetPixelsAsync(this.probeRT[1], 0, 0, 8, 8, this.probeBuf[1]),
    ])
      .then(commit)
      .catch(() => {
        this._syncProbe = true;
        try {
          // The targets may have been reused since; re-render before reading.
          this._probing = false;
          this._probeHorizon(camera, st);
        } catch (e) { /* keep last values */ }
      })
      .finally(() => { this._probing = false; });
  }

  dispose() {
    this.envRT?.dispose();
    this.pmrem?.dispose();
    this.probeRT?.forEach((rt) => rt.dispose());
  }
}

export { clamp, lerp, smoothstep };
