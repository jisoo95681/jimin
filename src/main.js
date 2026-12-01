/**
 * Stage machine and render loop.
 *
 *   search  →  arriving  →  facade  →  corridor  →  room
 *
 * One world scene carries the opening aerial and the facade, so the sea and
 * sky are literally the same surfaces in both — the colour cannot drift.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GradeShader } from './grade.js';

import { CAMERA, HOTEL, BRAND, EXTERIOR } from './config.js';
import { Atmosphere } from './sky.js';
import { Ocean } from './ocean.js';
import { Shore } from './shore.js';
import { Hotel } from './hotel.js';
import { Corridor } from './corridor.js';
import { FacadeView } from './facade.js';
import { UI } from './ui.js';
import { buildInventory, floorSummary } from './inventory.js';
import { formatKst, skyPhaseLabel } from './time.js';
import { Timeline, ease, bezier3, damp, clamp, lerp } from './anim.js';

const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);

class App {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.fade = document.getElementById('fade');

    this.imageMode = EXTERIOR.mode === 'image';
    this._initRenderer();
    this._initWorld();
    this._initInterior();
    this._initCamera();
    this._initUI();
    this._initFacade();
    this._initInput();

    this.stage = 'search';
    this.timeline = new Timeline();
    this.clock = new THREE.Clock();
    this.pointer = new THREE.Vector2(-9, -9);
    this.pointerPx = { x: 0, y: 0 };
    this.raycaster = new THREE.Raycaster();
    this.inventory = null;
    this.stay = null;
    this.hoverFloor = null;
    this.idle = 0;
    this.clockAccum = 9;

    this.ui.setStage('search', '');
    this._warmUp();
    window.addEventListener('resize', () => this._resize());
    this._resize();
    this.renderer.setAnimationLoop(() => this._frame());
  }

  /* ---------------- setup ---------------- */

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.5;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  _initWorld() {
    this.world = new THREE.Scene();
    this.world.fog = new THREE.FogExp2(0x9fb6c6, 0.000094);

    this.atmo = new Atmosphere(this.world, this.renderer);
    this.ocean = new Ocean(this.world);
    this.shore = new Shore(this.world);
    this.hotel = new Hotel(this.world);

    this.atmo.onEnvironment = (tex) => this.ocean.setEnvironment(tex);
    this.atmo.onHorizon = (st) => {
      // Fog takes the raw radiance so fogged geometry tone-maps to exactly the
      // sky behind it; the horizon line then disappears, as it should.
      this.world.fog.color.copy(st.horizonRadiance);
      if (this.corridor) this.corridor.setSkyState(st);
    };
  }

  _initInterior() {
    this.corridor = new Corridor(this.renderer);
  }

  _initCamera() {
    this.camera = new THREE.PerspectiveCamera(
      CAMERA.fov, window.innerWidth / window.innerHeight, CAMERA.near, CAMERA.far
    );
    this.camPos = v3(CAMERA.aerial.pos);
    this.camTarget = v3(CAMERA.aerial.target);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);

    this.composer = new EffectComposer(
      this.renderer,
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        samples: 4,
      })
    );
    this.renderPass = new RenderPass(this.world, this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.38, 0.55, 1.0);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(new ShaderPass(GradeShader));
  }

  /** In image mode the exterior is a photograph; the 3D world is not drawn. */
  _initFacade() {
    if (!this.imageMode) return;
    this.facadeView = new FacadeView(document.getElementById('facade'), {
      onPickFloor: (floor) => this.openFloor(floor),
      onHoverFloor: (floor, anchor) => this._facadeHover(floor, anchor),
    });
    this.facadeView.setCalibration(EXTERIOR.image);
    this.facadeView.setFraming(1.0, [0.5, 0.5]);
    this.facadeView.setOverlayVisible(false);
    this.facadeView.show();
    this.facadeShown = true;
    this.canvas.style.display = 'none';
  }

  /** Which layer the current stage belongs to. */
  _isInterior() {
    return ['corridor', 'entering', 'room', 'leaving'].includes(this.stage);
  }

  _applyLayers() {
    if (!this.imageMode) return;
    const interior = this._isInterior();
    this.canvas.style.display = interior ? 'block' : 'none';
    if (interior && this.facadeShown) { this.facadeView.hide(); this.facadeShown = false; }
    if (!interior && !this.facadeShown) { this.facadeView.show(); this.facadeShown = true; }
  }

  _facadeHover(floor, anchor) {
    if (!floor || !this.inventory || !anchor) { this.ui.hideFloorCard(); return; }
    const summary = floorSummary(this.inventory, floor);
    this.ui.showFloorCard(
      summary,
      clamp(anchor.x + 26, 12, window.innerWidth - 248),
      clamp(anchor.y - 70, 76, window.innerHeight - 220)
    );
  }

  _initUI() {
    this.ui = new UI({
      onSearch: (stay) => this.search(stay),
      onBack: () => this.back(),
    });
  }

  _initInput() {
    const onMove = (e) => {
      this.pointerPx.x = e.clientX;
      this.pointerPx.y = e.clientY;
      this.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerleave', () => { this.pointer.set(-9, -9); });

    this.canvas.addEventListener('click', () => this._onClick());
    window.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });

    // Touch and trackpad drag move down the corridor too; without this the
    // corridor is unreachable on a phone.
    let dragY = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.stage === 'corridor') dragY = e.clientY;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (dragY === null || this.stage !== 'corridor') return;
      const dy = dragY - e.clientY;
      if (Math.abs(dy) > 0.5) {
        this.corridor.scrollBy(dy * 3.2);
        dragY = e.clientY;
        this.dragged = true;
      }
    });
    const endDrag = () => { dragY = null; setTimeout(() => { this.dragged = false; }, 0); };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); this.back(); }
    });
  }

  /** Compile shaders and prime the environment before the curtain lifts. */
  _warmUp() {
    this.ui.setLoader(0.2);
    this.atmo.update(0.016, this.camera);
    this.ui.setLoader(0.55);
    this.renderer.compile(this.world, this.camera);
    this.ui.setLoader(0.85);
    requestAnimationFrame(() => {
      this.composer.render();
      this.ui.setLoader(1);
    });
  }

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.setSize(w, h);
    this.corridor?.resize(w, h);
    this.facadeView?.layout();
  }

  /* ---------------- stages ---------------- */

  search(stay) {
    if (this.stage !== 'search') return;
    this.stay = stay;
    this.inventory = buildInventory(stay);
    this.hotel.setInventory(this.inventory);
    this.ui.setSearchBusy(true);
    this.ui.setIntroVisible(false);
    this._goStage('arriving');

    if (this.imageMode) {
      this.facadeView.setInventory(this.inventory);
      const z0 = 1.0, c0 = [0.5, 0.5];
      const z1 = EXTERIOR.image.zoom, c1 = EXTERIOR.image.center;
      this.timeline.clear();
      this.timeline.add(2.6, (t) => {
        this.facadeView.setFraming(
          lerp(z0, z1, t),
          [lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t)]
        );
      }, ease.inOutCubic, () => {
        this.ui.setSearchBusy(false);
        this.facadeView.setOverlayVisible(true);
        this._goStage('facade');
      });
      return;
    }

    const from = this.camPos.clone();
    const fromT = this.camTarget.clone();
    const to = v3(CAMERA.facade.pos);
    const toT = v3(CAMERA.facade.target);
    // An arc rather than a straight line: the camera drops towards the water,
    // then levels off as the hotel fills the frame.
    const ctrl = new THREE.Vector3(
      lerp(from.x, to.x, 0.52),
      lerp(from.y, to.y, 0.78) - 26,
      lerp(from.z, to.z, 0.6)
    );

    this.timeline.clear();
    this.timeline.add(5.0, (t) => {
      bezier3(this.camPos, from, ctrl, to, t);
      this.camTarget.lerpVectors(fromT, toT, ease.inOutCubic(t));
    }, ease.cinematic, () => {
      this.ui.setSearchBusy(false);
      this._goStage('facade');
    });
  }

  openFloor(floor) {
    if (this.stage !== 'facade') return;
    const list = this.inventory.byFloor.get(floor) || [];
    if (!list.some((r) => r.available)) return;
    this.hotel.selectedFloor = floor;
    this.ui.hideFloorCard();
    if (this.imageMode) this.facadeView.setOverlayVisible(false);

    this._crossfade(() => {
      this.corridor.enter(floor, list, this.inventory.nights);
      this._goStage('corridor');
    });
  }

  enterRoom(room) {
    if (this.stage !== 'corridor' || !room?.available) return;
    this._goStage('entering');
    this.ui.showRoomTip(null);
    this.corridor.enterRoom(room, () => {
      this._goStage('room');
      this.ui.showRoomCard(room, this.inventory.nights);
    });
  }

  back() {
    switch (this.stage) {
      case 'room':
        this.ui.hideRoomCard();
        this._goStage('leaving');
        this.corridor.exitRoom(() => this._goStage('corridor'));
        break;
      case 'entering':
      case 'leaving':
        break;
      case 'corridor':
        this._crossfade(() => {
          this.corridor.leave();
          this.hotel.selectedFloor = null;
          this._goStage('facade');
        });
        break;
      case 'facade': {
        this._goStage('departing');
        this.hotel.setHoverFloor(null);
        this.ui.hideFloorCard();

        if (this.imageMode) {
          this.facadeView.setOverlayVisible(false);
          const z0 = EXTERIOR.image.zoom, c0 = EXTERIOR.image.center;
          this.timeline.clear();
          this.timeline.add(2.0, (t) => {
            this.facadeView.setFraming(
              lerp(z0, 1.0, t),
              [lerp(c0[0], 0.5, t), lerp(c0[1], 0.5, t)]
            );
          }, ease.inOutCubic, () => {
            this.facadeView.clearInventory();
            this.inventory = null;
            this.ui.setIntroVisible(true);
            this._goStage('search');
          });
          return;
        }

        const from = this.camPos.clone();
        const fromT = this.camTarget.clone();
        const to = v3(CAMERA.aerial.pos);
        const toT = v3(CAMERA.aerial.target);
        const ctrl = new THREE.Vector3(
          lerp(from.x, to.x, 0.48), lerp(from.y, to.y, 0.82) - 20, lerp(from.z, to.z, 0.4)
        );
        this.timeline.clear();
        this.timeline.add(3.6, (t) => {
          bezier3(this.camPos, from, ctrl, to, t);
          this.camTarget.lerpVectors(fromT, toT, ease.inOutCubic(t));
        }, ease.inOutQuint, () => {
          this.hotel.clearInventory();
          this.inventory = null;
          this.ui.setIntroVisible(true);
          this._goStage('search');
        });
        break;
      }
      default:
        break;
    }
  }

  _goStage(stage) {
    this.stage = stage;
    const labels = {
      search: '', arriving: '', departing: '',
      facade: `${BRAND.mark} · 외관`,
      corridor: `${this.hotel.selectedFloor}F 복도`,
      entering: `${this.hotel.selectedFloor}F 복도`,
      leaving: `${this.hotel.selectedFloor}F 복도`,
      room: this.corridor.currentRoom ? `${this.corridor.currentRoom.number}호` : '객실',
    };
    this.ui.setStage(stage, labels[stage] ?? '');
    this._applyLayers();
    this.renderPass.scene = this._activeScene();
    this.renderPass.camera = this._activeCamera();
  }

  _activeScene() {
    return (this.stage === 'corridor' || this.stage === 'entering' ||
            this.stage === 'room' || this.stage === 'leaving')
      ? this.corridor.scene : this.world;
  }

  _activeCamera() {
    return (this.stage === 'corridor' || this.stage === 'entering' ||
            this.stage === 'room' || this.stage === 'leaving')
      ? this.corridor.camera : this.camera;
  }

  _crossfade(midpoint) {
    this.fade.style.transition = 'opacity 420ms ease';
    this.fade.style.opacity = '1';
    setTimeout(() => {
      midpoint();
      requestAnimationFrame(() => {
        this.fade.style.transition = 'opacity 620ms ease';
        this.fade.style.opacity = '0';
      });
    }, 440);
  }

  /* ---------------- input ---------------- */

  _onClick() {
    if (this.dragged) return;
    if (this.imageMode && !this._isInterior()) return;
    if (this.stage === 'facade' && this.hoverFloor) {
      this.openFloor(this.hoverFloor);
    } else if (this.stage === 'corridor') {
      const room = this.corridor.hoveredRoom;
      if (room) this.enterRoom(room);
    }
  }

  _onWheel(e) {
    if (this.stage === 'corridor') {
      e.preventDefault();
      this.corridor.scrollBy(e.deltaY);
    }
  }

  /* ---------------- frame ---------------- */

  _frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.timeline.update(dt);

    const sky = this.atmo.update(dt, this.camera);
    this.renderer.toneMappingExposure = damp(
      this.renderer.toneMappingExposure, sky.exposure, 1.4, dt
    );

    // Bloom reads the HDR buffer, which is pre-exposure, while exposure moves
    // by more than three stops across the day. A fixed threshold therefore
    // blooms the midday sky and halos the building. Track exposure so the
    // threshold means the same thing on screen at any hour.
    this.bloom.threshold = 0.95 / Math.max(sky.exposure, 0.05);

    const interior = this._isInterior();
    if (!this.imageMode) {
      this.ocean.update(dt, this.camera, sky);
      this.shore.update(dt, sky);
      this.hotel.update(dt, this.camera, sky);
      this._updateCamera(dt);
      this._updateHover(dt);
    } else {
      this.facadeView?.update(dt);
    }

    if (this.corridor) {
      this.corridor.update(dt, this.stage, this.pointer, this.pointerPx, this.ui);
    }

    this.clockAccum += dt;
    if (this.clockAccum > 5) {
      this.clockAccum = 0;
      this.ui.setClock(formatKst(sky.date), skyPhaseLabel(sky.sunAltitudeDeg));
    }

    // In image mode nothing 3D is on screen until you step inside.
    if (!this.imageMode || interior) this.composer.render();
  }

  _updateCamera(dt) {
    this.idle += dt;
    const base = this.camPos;
    let x = base.x, y = base.y, z = base.z;

    if (this.stage === 'search') {
      // A slow drift over open water so the opening frame is never static.
      x += Math.sin(this.idle * 0.055) * 14;
      y += Math.sin(this.idle * 0.083 + 1.2) * 4.5;
      z += Math.cos(this.idle * 0.047) * 22;
    } else if (this.stage === 'facade') {
      // The sea the camera floats on, felt rather than seen.
      y += Math.sin(this.idle * 0.52) * 0.34 + Math.sin(this.idle * 0.31 + 2.1) * 0.22;
      z += Math.sin(this.idle * 0.23) * 1.1;
      x += Math.sin(this.idle * 0.17 + 0.6) * 0.8;
    }

    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.camTarget);
  }

  _updateHover(dt) {
    if (this.stage !== 'facade' || !this.inventory) {
      if (this.hoverFloor !== null) {
        this.hoverFloor = null;
        this.hotel.setHoverFloor(null);
        this.ui.hideFloorCard();
      }
      return;
    }
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const floor = this.hotel.pick(this.raycaster);
    if (floor !== this.hoverFloor) {
      this.hoverFloor = floor;
      this.hotel.setHoverFloor(floor);
      this.canvas.style.cursor = floor ? 'pointer' : 'default';
    }
    if (floor) {
      const summary = floorSummary(this.inventory, floor);
      const anchor = this.hotel.bandAnchor().project(this.camera);
      const x = (anchor.x * 0.5 + 0.5) * window.innerWidth + 26;
      const y = (-anchor.y * 0.5 + 0.5) * window.innerHeight - 70;
      const maxX = window.innerWidth - 248;
      this.ui.showFloorCard(summary, clamp(x, 12, maxX), clamp(y, 76, window.innerHeight - 220));
    } else {
      this.ui.hideFloorCard();
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  try {
    window.__maree = new App();
  } catch (err) {
    console.error(err);
    document.getElementById('loader').innerHTML =
      '<p style="color:#f4f1ea;font-size:.8rem;letter-spacing:.1em">이 브라우저에서 WebGL을 시작하지 못했습니다.</p>';
  }
});
