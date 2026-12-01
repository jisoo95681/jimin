/**
 * Global constants: brand, world geometry, palette, location.
 * Change BRAND here to rename the hotel everywhere.
 */

export const BRAND = {
  mark: 'MARÉE',
  markKo: '호텔 마레',
  place: '강릉 · 강문해변',
  tagline: '해변을 정면으로 마주한 15층, 240실',
};

/** Gangmun Beach, Gangneung. The coast faces east: the sun rises from the sea. */
export const LOCATION = {
  lat: 37.8003,
  lon: 128.9108,
  tzOffsetHours: 9, // KST, no DST
  name: '강릉',
};

/* ------------------------------------------------------------------ *
 * World axes
 *   +X = East  (out to sea)        -X = West (inland)
 *   -Z = North                     +Z = South
 *   +Y = Up
 * The hotel's ocean facade sits at x = 0 and faces +X.
 * ------------------------------------------------------------------ */

export const HOTEL = {
  /* Sized to the hero photograph rather than the other way round. The floor
   * count is measured from the picture: a row-brightness scan finds 16 balcony
   * slabs at an even 20 px pitch, which is 15 floors between them. The two
   * peaks above them are the glass lounge levels, not guest floors. Changing these two numbers carries through the inventory, the facade
   * and the corridor. */
  floors: 15,
  roomsPerSide: 8,
  floorHeight: 3.5,
  bayWidth: 7.0,
  podiumHeight: 7.2,
  plinthY: 2.2,
  bodyDepth: 19.0,
  balconyReach: 2.7,
  get coreWidth() { return this.roomsPerSide * this.bayWidth; }, // 70
  wingWidth: 17.0,
  get facadeWidth() { return this.coreWidth + this.wingWidth * 2; }, // 88
  get guestTopY() { return this.plinthY + this.podiumHeight + this.floors * this.floorHeight; },
  /** World Y of the floor slab for guest floor n (1-indexed). */
  floorY(n) { return this.plinthY + this.podiumHeight + (n - 1) * this.floorHeight; },
};

export const SHORE = {
  deckEnd: 30,      // pool deck runs x 2.7 -> 30
  sandEnd: 78,      // sand runs x 30 -> 78
  waterline: 78,
  deckY: 2.2,
  sandCrestY: 2.35,
};

export const CAMERA = {
  fov: 26,
  /* With far at 60 km, a near plane of 0.1 leaves only centimetres of depth
   * precision out at the hotel, which is what made the facade shimmer. The
   * world camera never gets within a metre of anything. */
  near: 1.2,
  far: 60000,
  /** Opening: high over open water, looking out to sea. The coast runs off to
   *  the left with the hotel a small white mass near the horizon. */
  aerial: { pos: [980, 210, 980], target: [350, 44, -60] },
  /** Arrival: low and dead-on, the way the hotel reads from a boat — open
   *  water in the foreground and the building looked at very slightly from
   *  below, which is what flatters a long facade. */
  facade: { pos: [240, 17, 0], target: [0, 30, 0] },
};

/**
 * The exterior is a photograph with the interaction laid over it.
 *
 * `quad` is where the guest floors sit in the picture, in normalised image
 * coordinates, clockwise from the top-left. Read off a labelled grid rendered
 * over the image; the floor and bay counts come from autocorrelating the
 * balcony bands. `zoom` and `center` frame the shot without cutting the file.
 */
export const EXTERIOR = {
  mode: 'image',
  image: {
    src: 'assets/hero.webp',
    quad: [[0.3634, 0.2448], [0.5984, 0.2448], [0.6105, 0.6263], [0.3557, 0.6263]],
    get floors() { return HOTEL.floors; },
    get bays() { return HOTEL.roomsPerSide; },
    windowInset: [0.10, 0.22],
    zoom: 1.5,
    center: [0.484, 0.43],
  },
};

/** Luxury-hotel palette, grounded in the warm-neutral / walnut / brass direction. */
export const PALETTE = {
  walnutDark: 0x3c2a1d,
  walnut: 0x5a3d28,
  walnutLight: 0x7a5739,
  brass: 0xb9924f,
  brassDark: 0x7d6132,
  cream: 0xe9e2d6,
  plaster: 0xded5c6,
  taupe: 0xbcab96,
  limestone: 0xd9d0c1,
  travertine: 0xcfc3ae,
  carpetGround: 0x2b2a2d,
  carpetFigure: 0x7d6a45,
  boucle: 0xded5c7,
  charcoal: 0x25262a,
  facadeWhite: 0xf2efe9,
  facadeShade: 0xd9d4ca,
  glassDark: 0x0e1a24,
  lampWarm: 0xffc182,   // ~2800K
  coveWarm: 0xffd3a0,
};

export const SEA = {
  /** Deep-water body colour. The sky env map supplies everything else. */
  deep: 0x061a26,
  shallow: 0x1d6a76,
};
