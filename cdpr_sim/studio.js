import * as THREE from 'three';
import { createContactPass } from './occlusion.js';

// A photographic sweep, in metres. The robot's feet sit 5 mm below CAD zero.
const FLOOR_Y = -0.005;

// Capture an HDR light tent once. Long strip lights give the radiused edges
// continuous highlights, while the flags break up reflections in the flat faces.
function makeEnvironment(renderer) {
  const room = new THREE.Scene();
  const tent = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 ray;
      void main() {
        ray = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec3 ray;
      float panel(vec2 uv, vec2 centre, vec2 size, float feather) {
        vec2 delta = abs(uv - centre) - size;
        return 1. - smoothstep(-feather, feather, max(delta.x, delta.y));
      }
      void main() {
        vec3 d = normalize(ray);
        vec2 wall = vec2(atan(d.x, d.z), d.y);
        vec3 daylight = vec3(.87, .94, 1.);
        vec3 paper = vec3(1., .96, .89);
        vec3 light = daylight * (.045 + .19 * max(d.y, 0.));
        light += paper * (.52 + .31 * d.x) * smoothstep(.06, .78, -d.y);
        light += daylight * 1.55 * panel(wall, vec2(-.49, -.36), vec2(.21, .15), .24);
        light += paper * 2.9 * panel(wall, vec2(-.14, -.34), vec2(.048, .33), .06);
        light += paper * 1.75 * panel(wall, vec2(2.49, -.18), vec2(.14, .43), .14);
        light += daylight * 1.5 * panel(wall, vec2(1.42, -.25), vec2(.24, .74), .16);
        light += paper * 5. * panel(wall, vec2(-1.04, .31), vec2(.36, .49), .07);
        light += paper * 14. * panel(wall, vec2(-1.53, .27), vec2(.036, .69), .014);
        light += daylight * 8. * panel(wall, vec2(1.96, .42), vec2(.36, .14), .03);
        light += daylight * 12. * panel(wall, vec2(.42, .4), vec2(.055, .56), .024);
        light += paper * 2.6 * panel(wall, vec2(-2.78, .405), vec2(.32, .11), .12);
        light += daylight * 6. * panel(wall, vec2(-2.98, .21), vec2(.057, .24), .025);
        light += daylight * 4. * smoothstep(.84, .99, d.y);
        gl_FragColor = vec4(light, 1.);
      }`,
  }));
  room.add(tent);
  const generator = new THREE.PMREMGenerator(renderer);
  const environment = generator.fromScene(room, 0.008);
  generator.dispose();
  tent.geometry.dispose();
  tent.material.dispose();
  return environment.texture;
}

// Pre-filter the stationary machine's footprint at several heights. All drawing
// coordinates are CAD millimetres. The overhead rails have a much wider penumbra
// than the motor cases and the rubber pads in contact with the surface.
function makeShadowMap(frame, motor, lower) {
  const size = 1536;
  function surface() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    return canvas.getContext('2d');
  }
  const map = surface();
  const layer = surface();
  map.fillStyle = 'white';
  map.fillRect(0, 0, size, size);
  const w = (frame.innerW + frame.rail) / 2;
  const d = (frame.innerD + frame.rail) / 2;
  function box(x, y, width, height, radius = 3) {
    layer.beginPath();
    layer.roundRect(x - width / 2, y - height / 2, width, height, radius);
    layer.fill();
  }
  function rails() {
    for (const side of [-1, 1]) {
      box(0, side * d, 2 * w + frame.rail, frame.rail);
      box(side * w, 0, frame.rail, 2 * d + frame.rail);
    }
  }
  function corners(draw) {
    for (const x of [-1, 1]) for (const y of [-1, 1]) draw(x, y);
  }
  function cases() {
    corners((x, y) => {
      box(x * motor.railX, y * (d + 43), 65, 57);
      box(x * (motor.railX + 44), y * (d + 50), 25, 32);
      if (lower) {
        box(x * (w + 43), y * motor.lowerRailY, 57, 65);
        box(x * (w + 50), y * (motor.lowerRailY + 44), 32, 25);
      }
    });
  }
  function shade(draw, blur, opacity, dx = 0, dy = 0) {
    layer.clearRect(0, 0, size, size);
    layer.save();
    layer.translate(size / 2 + dx, size / 2 - dy);
    layer.scale(1, -1);
    draw();
    layer.restore();
    map.filter = `blur(${blur}px)`;
    map.globalAlpha = opacity;
    map.drawImage(layer.canvas, 0, 0);
  }
  shade(() => box(0, 0, 620, 630, 85), 76, 0.095);
  shade(rails, 40, 0.48, 170, 88);
  shade(() => corners((x, y) => {
    layer.save();
    layer.translate(x * w, y * d);
    layer.rotate(0.48);
    box(85, 0, 200, 36);
    layer.restore();
  }), 28, 0.33);
  shade(() => { rails(); cases(); }, 17, 0.38, 13, 7);
  shade(cases, 8, 0.64, 5, 2);
  shade(rails, 6, 0.74, 2, 1);
  shade(rails, 2, 0.5);
  shade(() => corners((x, y) => box(x * w, y * d, 32, 32, 9)), 2, 0.92);
  const texture = new THREE.CanvasTexture(map.canvas);
  texture.anisotropy = 4;
  return texture;
}

function makeSweep(reflection, shadow) {
  const sweep = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: {
      floorY: { value: FLOOR_Y },
      shadow: { value: shadow },
      reflection: { value: reflection },
      tool: { value: new THREE.Vector3() },
    },
    vertexShader: `
      varying vec3 ray;
      varying vec2 screen;
      void main() {
        screen = uv;
        ray = vec3(position.x / projectionMatrix[0][0], position.y / projectionMatrix[1][1], -1.) * mat3(viewMatrix);
        gl_Position = vec4(position.xy, 1., 1.);
      }`,
    fragmentShader: `
      varying vec3 ray;
      varying vec2 screen;
      uniform float floorY;
      uniform sampler2D shadow;
      uniform sampler2D reflection;
      uniform vec3 tool;
      float grain(vec2 p) {
        vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z) - .5;
      }
      void main() {
        vec2 v = screen - vec2(.44, .62);
        float window = screen.x * .62 + screen.y;
        float illumination = 1.33 - .72 * dot(v, v) + .21 * screen.y
          - .71 * smoothstep(.86, 1.68, window)
          - .47 * (1. - smoothstep(.32, .86, window));
        vec3 paper = mix(vec3(.9, .94, .99), vec3(1., .987, .963), screen.y);
        vec3 color = paper * illumination;
        if (cameraPosition.y > floorY && ray.y < -.0001) {
          vec2 p = cameraPosition.xz + ray.xz * (floorY - cameraPosition.y) / ray.y;
          vec2 mapUV = p * vec2(1., -1.) / 1.536 + .5;
          float ao = texture2D(shadow, mapUV).r;
          // The suspended cradle casts a soft shadow that follows its pose.
          float height = max(.03, tool.y);
          vec2 delta = p - tool.xz - vec2(.355, -.18) * height;
          delta /= vec2(.088, .043) + height * .3;
          ao *= 1. - .36 * exp(-dot(delta, delta)) / (1. + 3. * height);
          color *= pow(ao, 1.65);
          // Rough satin surface: only the near-contact reflections stay legible.
          vec2 mirrorUV = vec2(screen.x, 1. - screen.y);
          float blur = 2.6 + 2.8 * smoothstep(.0, .15, abs(max(abs(p.x), abs(p.y)) - .29));
          vec4 mirrored = textureLod(reflection, mirrorUV, blur);
          float fade = 1. - smoothstep(.35, .71, length(p));
          color += .22 * fade * (mirrored.rgb - color * mirrored.a);
          color *= 1. + .036 * grain(floor(p * 1200.)) * fade;
        }
        gl_FragColor = vec4(color, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb += grain(gl_FragCoord.xy) * .012;
      }`,
  }));
  sweep.frustumCulled = false;
  sweep.renderOrder = -1;
  return sweep;
}

export function createStudio(renderer, scene, camera, frame, motor) {
  scene.environment = makeEnvironment(renderer);
  scene.environmentIntensity = 0.92;
  const key = new THREE.DirectionalLight(0xfff3e4, 2.2);
  key.position.set(-0.8, 2.3, 0.42);
  key.target.position.y = 0.23;
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -.52, right: .52, top: .52, bottom: -.52, near: 1.5, far: 3 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.00038;
  key.shadow.bias = -0.00012;
  key.shadow.radius = 3.5;
  const rim = new THREE.DirectionalLight(0xe4efff, 1.35);
  rim.position.set(1.2, 0.72, -1.4);
  scene.add(key, key.target, rim);

  const reflection = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true,
  });
  const mirror = new THREE.PerspectiveCamera();
  const direction = new THREE.Vector3();
  const shadows = [null, makeShadowMap(frame, motor, true)];
  const sweep = makeSweep(reflection.texture, shadows[1]);
  scene.add(sweep);
  const contacts = createContactPass();
  renderer.shadowMap.autoUpdate = false;
  return {
    render(tool, lower, moved) {
      const mode = Number(lower);
      shadows[mode] ??= makeShadowMap(frame, motor, lower);
      sweep.material.uniforms.shadow.value = shadows[mode];
      tool.getWorldPosition(sweep.material.uniforms.tool.value);
      renderer.shadowMap.needsUpdate = moved;
      sweep.visible = false;
      if (camera.position.y > FLOOR_Y) {
        // Reflect the orbit camera in the tabletop, sharing the main shadow map.
        const h = Math.round(700 / Math.max(1, camera.aspect));
        reflection.setSize(Math.round(h * camera.aspect), h);
        mirror.copy(camera);
        mirror.position.y = 2 * FLOOR_Y - camera.position.y;
        camera.getWorldDirection(direction);
        direction.y *= -1;
        mirror.lookAt(direction.add(mirror.position));
        renderer.setRenderTarget(reflection);
        renderer.render(scene, mirror);
        renderer.setRenderTarget(null);
      }
      sweep.visible = true;
      renderer.render(scene, camera);
      sweep.visible = false;
      contacts(renderer, scene, camera);
      sweep.visible = true;
    },
  };
}
