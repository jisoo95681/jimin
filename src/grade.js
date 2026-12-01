/**
 * Final grade.
 *
 * ACES lands the image in a safe, slightly flat middle. A real-estate film
 * frame is darker in the corners, a touch more contrasted, and carries cool
 * shadows against warm highlights. This runs last, after tone mapping, so it
 * works in display space where those moves are predictable.
 */

import * as THREE from 'three';

export const GradeShader = {
  name: 'GradeShader',

  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.13 },
    uSaturation: { value: 1.14 },
    /** Cool the toe, warm the shoulder. */
    uLift: { value: new THREE.Vector3(0.0, 0.006, 0.016) },
    uGain: { value: new THREE.Vector3(1.0, 0.993, 0.972) },
    uVignette: { value: 0.3 },
  },

  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,

  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    uniform vec3 uLift;
    uniform vec3 uGain;
    varying vec2 vUv;

    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;

      c = c * uGain + uLift * (1.0 - c);
      c = (c - 0.5) * uContrast + 0.5;

      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSaturation);

      vec2 d = vUv - 0.5;
      c *= 1.0 - uVignette * dot(d, d) * 2.1;

      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }
  `,
};
