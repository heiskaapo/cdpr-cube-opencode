import * as THREE from 'three';

// Short-range ambient occlusion for the real joints, slots, fasteners and printed
// parts. Only the indirect shadow is filtered; the original MSAA image (including
// the subpixel cables) is never resampled through a postprocessing target.
export function createContactPass() {
  const normals = new THREE.WebGLRenderTarget(1, 1, {
    depthTexture: new THREE.DepthTexture(1, 1),
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  const shade = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const normalMaterial = new THREE.MeshNormalMaterial();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const pass = new THREE.Scene();
  pass.add(quad);
  const vertexShader = `
    varying vec2 screen;
    void main() {
      screen = uv;
      gl_Position = vec4(position.xy, 0., 1.);
    }`;
  const estimate = new THREE.ShaderMaterial({
    vertexShader,
    uniforms: {
      surface: { value: normals.texture },
      depth: { value: normals.depthTexture },
      clip: { value: new THREE.Vector2() },
    },
    fragmentShader: `
      varying vec2 screen;
      uniform sampler2D surface;
      uniform sampler2D depth;
      uniform vec2 clip;
      uniform mat4 projectionMatrix;
      vec3 point(vec2 uv) {
        float z = texture2D(depth, uv).r;
        float distance = clip.x * clip.y / (clip.y + (clip.x - clip.y) * z);
        return distance * vec3((uv * 2. - 1.) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]), -1.);
      }
      void main() {
        vec3 p = point(screen);
        if (-p.z > clip.y * .99) {
          gl_FragColor = vec4(1.);
          return;
        }
        vec3 n = normalize(texture2D(surface, screen).xyz * 2. - 1.);
        vec2 size = vec2(textureSize(depth, 0));
        float pixelsPerMetre = -.5 * size.y * projectionMatrix[1][1] / p.z;
        float radius = min(82., .038 * pixelsPerMetre);
        float angle = 6.283185 * fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584))));
        vec2 stepDir = vec2(cos(angle), sin(angle));
        float amount = 0.;
        for (int i = 0; i < 20; i++) {
          float t = (float(i) + .5) / 20.;
          vec2 q = screen + round((1.25 + t * t * radius) * stepDir) / size;
          vec3 v = point(q) - p;
          float vv = max(dot(v, v), .00000001);
          float facing = (dot(n, v) - .000075) * inversesqrt(vv);
          amount += max(facing - .04, 0.) * max(0., 1. - vv / (.038 * .038));
          stepDir = mat2(-.73737, .67549, -.67549, -.73737) * stepDir;
        }
        // Retain view depth with the occlusion for the edge-aware resolve.
        gl_FragColor = vec4(exp(-.24 * amount), -p.z / 5., 0., 1.);
      }`,
  });
  const resolve = new THREE.ShaderMaterial({
    vertexShader,
    uniforms: { shade: { value: shade.texture } },
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.MultiplyBlending,
    fragmentShader: `
      varying vec2 screen;
      uniform sampler2D shade;
      void main() {
        vec2 centre = texture2D(shade, screen).rg;
        if (centre.y > .999) {
          gl_FragColor = vec4(1.);
          return;
        }
        vec2 texel = 1. / vec2(textureSize(shade, 0));
        float total = 0., weight = 0.;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 offset = vec2(i, j);
            vec2 tap = texture2D(shade, screen + texel * offset * 1.4).rg;
            float w = 1. / (1. + dot(offset, offset) * .45 + abs(tap.y - centre.y) * 360.);
            total += tap.x * w;
            weight += w;
          }
        }
        gl_FragColor = vec4(vec3(total / weight), 1.);
      }`,
  });
  const resolution = new THREE.Vector2();
  return (renderer, scene, camera) => {
    renderer.getDrawingBufferSize(resolution);
    const scale = Math.min(1, 1480 / Math.max(resolution.x, resolution.y));
    resolution.multiplyScalar(scale).round();
    normals.setSize(resolution.x, resolution.y);
    shade.setSize(resolution.x, resolution.y);
    scene.overrideMaterial = normalMaterial;
    renderer.setRenderTarget(normals);
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    estimate.uniforms.clip.value.set(camera.near, camera.far);
    quad.material = estimate;
    renderer.setRenderTarget(shade);
    renderer.render(pass, camera);
    quad.material = resolve;
    renderer.setRenderTarget(null);
    renderer.autoClear = false;
    renderer.render(pass, camera);
    renderer.autoClear = true;
  };
}
