import * as THREE from 'three';

// Linear (non-colour) surface data. One tile spans 32 layers of filament
// or a 90 x 28 mm patch of aluminum, regardless of the length of the part.
export function surfaceTexture(filament = false) {
  const size = 512;
  const pixels = new Uint8Array(size * size * 4);
  let seed = 1337;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let y = 0; y < size; y++) {
    const ridge = Math.cos(y * Math.PI / 8);
    const row = filament
      ? 197 + 24 * ridge + 10 * Math.sin(y * Math.PI / 32) + 12 * noise()
      : 206 + 30 * noise() + 7 * Math.sin(y * .4);
    let fleck = 0;
    for (let x = 0; x < size; x++) {
      if (filament && x % 8 === 0) fleck = 16 * noise();
      const value = Math.round(row + fleck + 18 * noise());
      const i = (y * size + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
      pixels[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(pixels, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// STL facets have no UVs. Project along the build axis for perimeter walls,
// switching to diagonal infill on horizontal faces (0.2 mm layer height).
export function printUVs(geometry, sideways) {
  const { position, normal } = geometry.attributes;
  const uv = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = sideways ? position.getZ(i) : position.getY(i);
    const z = sideways ? position.getY(i) : position.getZ(i);
    const flat = Math.abs(sideways ? normal.getY(i) : normal.getZ(i)) > .92;
    uv.setXY(i, (x + y) / 12, flat ? (x - y) / 18 : z / 6.4);
  }
  geometry.setAttribute('uv', uv);
}

export function canvasMap(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d', { willReadFrequently: true }));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

// Original OLED wallpaper: overlapping sweeps of backlit silk, drawn at the
// aspect ratio of the glass. Only the display emits; the bezel stays reflective.
export function wallpaper() {
  return canvasMap(1536, 684, ctx => {
    ctx.scale(1.5, 1.5);
    const bg = ctx.createLinearGradient(20, 0, 740, 450);
    bg.addColorStop(0, '#080e19');
    bg.addColorStop(.45, '#263c52');
    bg.addColorStop(1, '#030711');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 456);

    // Rasterize in columns rather than stroking thousands of overlapping
    // paths on the same GPU that is compiling the 3D scene.
    const { width, height } = ctx.canvas;
    const image = ctx.getImageData(0, 0, width, height);
    function fold(top, bottom, stops, gleam) {
      const color = ctx.createLinearGradient(0, 0, 1024, 0);
      stops.forEach(([x, hex]) => color.addColorStop(x, hex));
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1024, 1);
      const base = ctx.getImageData(0, 0, width, 1).data;
      let t = 0;
      const bezier = ([a, b, c, d]) => 1.5 * ((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b
        + 3 * (1 - t) * t * t * c + t ** 3 * d);
      const axis = [-4, 540, 565, 1030];
      for (let x = 0; x < width; x++) {
        while (bezier(axis) < x) t += .0001;
        const y0 = bezier(top);
        const y1 = bezier(bottom);
        for (let y = Math.max(0, Math.ceil(y0)); y < Math.min(height, y1); y++) {
          const f = (y - y0) / (y1 - y0);
          const shine = .5 * Math.exp(-f * 13) + .035 * Math.sin(f * 425);
          const light = Math.max(.03, 1 - f * 1.6);
          for (let i = 0; i < 3; i++) {
            const value = base[x * 4 + i];
            image.data[(y * width + x) * 4 + i] = 4 + (value + (gleam[i] - value) * shine) * light;
          }
        }
      }
    }
    fold([98, 520, -380, 52], [680, 340, 510, 520],
      [[0, '#162133'], [.32, '#526a84'], [.65, '#b9c9cc'], [1, '#141a29']], [205, 229, 255]);
    fold([248, 590, -310, 114], [640, 590, 212, 720],
      [[0, '#210919'], [.28, '#c7270e'], [.54, '#ff7216'], [.78, '#ffbc64'], [1, '#eb3b13']], [255, 206, 129]);
    fold([168, 730, -150, 180], [610, 520, 515, 660],
      [[0, '#8e1617'], [.23, '#e7390b'], [.49, '#ff850e'], [.67, '#ffad26'], [1, '#8e1112']], [255, 226, 155]);
    fold([450, 650, -100, 321], [760, 700, 530, 600],
      [[0, '#05060c'], [.42, '#3a0d1a'], [.69, '#af230c'], [1, '#f95c12']], [255, 120, 54]);
    ctx.putImageData(image, 0, 0);
  });
}
