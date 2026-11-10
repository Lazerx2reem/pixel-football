// The one and only palette. Every sprite is authored in these indices and the
// post-process shader quantizes the lit frame back onto them.
// Keep exactly 32 entries: the shader has a fixed-size uniform array.

export const PALETTE_HEX = [
  '#0b0d1a', // 0  ink
  '#1a1c2c', // 1  night
  '#2a2f4e', // 2  navy
  '#414a73', // 3  slate
  '#6b7aa8', // 4  steel
  '#a3b4d6', // 5  pale blue
  '#e8eef5', // 6  chalk
  '#ffffff', // 7  white
  '#0e2a1e', // 8  deep green
  '#14402a', // 9  dark green
  '#1e5a32', // 10 green
  '#2f7a3c', // 11 mid green
  '#4c9a48', // 12 light green
  '#7fbf55', // 13 bright green
  '#b8dc6a', // 14 lime
  '#f2e77a', // 15 pale yellow
  '#f6c443', // 16 yellow
  '#e8892e', // 17 orange
  '#c4502a', // 18 rust
  '#8a2b2b', // 19 dark red
  '#d83a3a', // 20 red
  '#f27a6a', // 21 salmon
  '#4a2a22', // 22 dark brown
  '#7a4a32', // 23 brown
  '#b87a4e', // 24 tan
  '#e6b088', // 25 skin
  '#2a4fa8', // 26 blue
  '#3f86e0', // 27 bright blue
  '#6fd0f0', // 28 cyan
  '#5a3a7a', // 29 purple
  '#6e6e78', // 30 grey
  '#b0b0b8', // 31 light grey
];

export const PALETTE_SIZE = 32;

// Named indices so art code reads like art, not numbers.
export const C = {
  INK: 0, NIGHT: 1, NAVY: 2, SLATE: 3, STEEL: 4, PALE: 5, CHALK: 6, WHITE: 7,
  G0: 8, G1: 9, G2: 10, G3: 11, G4: 12, G5: 13, LIME: 14,
  CREAM: 15, YELLOW: 16, ORANGE: 17, RUST: 18, MAROON: 19, RED: 20, SALMON: 21,
  BROWN0: 22, BROWN1: 23, TAN: 24, SKIN: 25,
  BLUE: 26, SKY: 27, CYAN: 28, PURPLE: 29, GREY: 30, SILVER: 31,
  NONE: 255,
};

// Float RGB (0..1) for shader uniforms and sprite tints, and bytes for texture builds.
export const PAL_F = new Float32Array(PALETTE_SIZE * 3);
export const PAL_U8 = new Uint8Array(PALETTE_SIZE * 3);
for (let i = 0; i < PALETTE_SIZE; i++) {
  const h = PALETTE_HEX[i];
  for (let k = 0; k < 3; k++) {
    const v = parseInt(h.substr(1 + k * 2, 2), 16);
    PAL_U8[i * 3 + k] = v;
    PAL_F[i * 3 + k] = v / 255;
  }
}
