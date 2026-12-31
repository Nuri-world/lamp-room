import * as THREE from 'three'
import type { Lamp } from './lamp'

// SDF 화병: 삼각형 없이 수식으로만 만든 물체를 프래그먼트 셰이더에서 레이마칭으로 그린다.
// 상자는 "여기 안쪽만 레이마칭해라"라고 알려 주는 틀이고, 화면에 보이는 모양은 전부 map()이 정한다.
const HALF = new THREE.Vector3(0.2, 0.3, 0.2) // 상자의 절반 크기 (미터)

const vertexShader = /* glsl */ `
out vec3 vLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

const fragmentShader = /* glsl */ `
uniform mat4 projectionMatrix;
uniform mat4 modelViewMatrix;
uniform vec3 uCamera;      // 물체 기준 카메라 위치
uniform vec3 uHalf;
uniform float uTwist;      // 라디안
uniform float uTwistStart, uTwistEnd; // 비틀 구간 (높이 비율)
uniform float uStep;       // 레이마칭 보폭
uniform float uBlend;
uniform float uFlute;
uniform vec3 uColor;
uniform vec3 uLampPos, uLampDir, uLampColor;
uniform float uLampCosIn, uLampCosOut;
uniform vec3 uSunDir, uSunColor, uSky, uGround;
in vec3 vLocal;

// ───────── 여기부터가 모양을 정하는 부분 ─────────

// 두 거리값을 부드럽게 잇는 최솟값. k가 클수록 이음새가 완만하다
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * h * k / 6.0;
}
float sdSphere(vec3 p, float r) { return length(p) - r; }
float sdCylinder(vec3 p, float r, float h) {
  vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}
float sdTorus(vec3 p, float R, float r) { return length(vec2(length(p.xz) - R, p.y)) - r; }

// 구간 비틀기 (역매핑)
// 연구 툴 DgViewer의 Twist와 같은 방식: 비틀린 물체를 직접 만들지 않고,
// 질의점을 반대로 돌린 위치에서 원래 물체의 거리값을 읽는다
vec3 untwist(vec3 p) {
  float height = (p.y + uHalf.y) / (2.0 * uHalf.y);                                // 0 = 바닥, 1 = 맨 위
  float t = clamp((height - uTwistStart) / (uTwistEnd - uTwistStart), 0.0, 1.0);   // 구간 아래는 0, 위는 1
  t = t * t * (3.0 - 2.0 * t);                                                     // 구간 경계에서 꺾이지 않고 부드럽게 시작하고 끝난다
  float angle = t * uTwist;
  float cA = cos(-angle);
  float sA = sin(-angle);
  return vec3(p.x * cA - p.z * sA, p.y, p.x * sA + p.z * cA);
}

float map(vec3 p) {
  p = untwist(p);
  float body = sdSphere((p - vec3(0.0, -0.10, 0.0)) * vec3(1.0, 0.85, 1.0), 0.135);
  float foot = sdCylinder(p - vec3(0.0, -0.265, 0.0), 0.065, 0.02);
  float neck = sdCylinder(p - vec3(0.0, 0.11, 0.0), 0.035, 0.13);
  float lip = sdTorus(p - vec3(0.0, 0.245, 0.0), 0.05, 0.014);
  float d = smin(smin(smin(body, foot, uBlend), neck, uBlend), lip, uBlend);
  // 세로 골: 비틀면 나선 무늬가 된다
  float fade = smoothstep(0.02, 0.09, length(p.xz));
  return d + uFlute * fade * cos(8.0 * atan(p.z, p.x));
}

// ───────── 여기부터는 그리는 부분 ─────────

vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.0008, -0.0008);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

// 빛까지 가는 길에 자기 몸이 막고 있으면 어둡게
float selfShadow(vec3 p, vec3 dir) {
  float t = 0.01, res = 1.0;
  for (int i = 0; i < 24; i++) {
    float d = map(p + dir * t);
    res = min(res, 12.0 * d / t);
    t += clamp(d * uStep, 0.004, 0.05);
    if (res < 0.01 || t > 0.45) break;
  }
  return clamp(res, 0.0, 1.0);
}

void main() {
  vec3 ro = uCamera;
  vec3 rd = normalize(vLocal - uCamera);
  // 광선이 상자에 들어가고 나오는 거리
  vec3 t0 = (-uHalf - ro) / rd, t1 = (uHalf - ro) / rd;
  vec3 tMin = min(t0, t1), tMax = max(t0, t1);
  float t = max(max(tMin.x, max(tMin.y, tMin.z)), 0.0);
  float tEnd = min(tMax.x, min(tMax.y, tMax.z));

  bool hit = false;
  float d = 0.0;
  for (int i = 0; i < 180; i++) {
    d = map(ro + rd * t);
    if (d < 0.0005) { hit = true; break; }
    t += d * uStep; // 비틀면 거리값이 실제보다 커지므로 보폭을 줄인다
    if (t > tEnd) break;
  }
  if (!hit && (t > tEnd || d > 0.004)) discard; // 옆면을 스치는 광선은 충분히 가까우면 맞은 것으로 본다

  vec3 p = ro + rd * t;
  vec3 n = normalAt(p);

  // 다른 물체와 앞뒤가 맞도록 실제 표면의 깊이를 기록한다
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;

  vec3 toLamp = uLampPos - p;
  float dist = length(toLamp);
  vec3 l = toLamp / dist;
  float cone = smoothstep(uLampCosOut, uLampCosIn, dot(-l, uLampDir));
  vec3 lamp = uLampColor * cone / (dist * dist);
  vec3 light = lamp * max(dot(n, l), 0.0) * selfShadow(p + n * 0.004, l);
  light += uSunColor * max(dot(n, uSunDir), 0.0) * selfShadow(p + n * 0.004, uSunDir);
  light += mix(uGround, uSky, n.y * 0.5 + 0.5);

  // 유약을 바른 도자기 느낌의 하이라이트
  vec3 h = normalize(l - rd);
  vec3 spec = lamp * pow(max(dot(n, h), 0.0), 90.0) * 0.5 * step(0.0, dot(n, l));

  gl_FragColor = vec4(uColor * light / 3.14159265 + spec, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

export class Vase extends THREE.Group {
  material: THREE.ShaderMaterial

  constructor() {
    super()
    const v = () => new THREE.Vector3()
    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      side: THREE.BackSide, // 뒷면으로 그리면 카메라가 상자에 가까이 가도 사라지지 않는다
      uniforms: {
        uCamera: { value: v() },
        uHalf: { value: HALF },
        uTwist: { value: 0 },
        uTwistStart: { value: 0 },
        uTwistEnd: { value: 1 },
        uStep: { value: 0.6 },
        uBlend: { value: 0.09 },
        uFlute: { value: 0.004 },
        uColor: { value: new THREE.Color('#d9e2e6') },
        uLampPos: { value: v() },
        uLampDir: { value: v() },
        uLampColor: { value: new THREE.Color() },
        uLampCosIn: { value: 0 },
        uLampCosOut: { value: 0 },
        uSunDir: { value: v() },
        uSunColor: { value: new THREE.Color() },
        uSky: { value: new THREE.Color() },
        uGround: { value: new THREE.Color() },
      },
    })
    const box = new THREE.Mesh(new THREE.BoxGeometry(HALF.x * 2, HALF.y * 2, HALF.z * 2), this.material)
    box.position.y = HALF.y - 0.015
    this.add(box)

    // 바닥 그림자는 비슷한 모양의 보이지 않는 메시가 대신 만든다
    const outline = [[0, 0], [0.07, 0], [0.075, 0.04], [0.13, 0.13], [0.135, 0.19], [0.1, 0.29], [0.045, 0.36], [0.037, 0.45], [0.062, 0.53], [0, 0.53]]
    const shadow = new THREE.Mesh(
      new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 32),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }),
    )
    shadow.castShadow = true
    this.add(shadow)
  }

  // 각도(도)와 비틀 구간(0~1 높이 비율)을 정한다
  setTwist(degrees: number, start: number, end: number) {
    const u = this.material.uniforms
    const from = Math.min(start, end - 0.35) // 구간이 너무 좁으면 모양이 찢어져서 최소 폭을 둔다
    u.uTwist.value = THREE.MathUtils.degToRad(degrees)
    u.uTwistStart.value = from
    u.uTwistEnd.value = end
    // 급하게 비틀수록 거리값이 더 많이 부풀려진다. 그만큼 보폭을 줄여야 표면을 뚫고 지나가지 않는다
    const slope = (1.5 * 0.14 * Math.abs(u.uTwist.value)) / ((end - from) * 2 * HALF.y)
    u.uStep.value = 0.9 / Math.sqrt(1 + slope * slope)
  }

  // 매 프레임: 카메라와 조명을 화병 기준 좌표로 바꿔서 셰이더에 넘긴다
  update(camera: THREE.Camera, lamp: Lamp, sun: THREE.DirectionalLight, sky: THREE.HemisphereLight) {
    const u = this.material.uniforms
    const box = this.children[0]
    box.updateWorldMatrix(true, false)
    u.uCamera.value.copy(box.worldToLocal(camera.getWorldPosition(new THREE.Vector3())))
    const from = lamp.light.getWorldPosition(new THREE.Vector3())
    const to = lamp.light.target.getWorldPosition(new THREE.Vector3())
    u.uLampDir.value.copy(to).sub(from).normalize()
    u.uLampPos.value.copy(box.worldToLocal(from))
    u.uLampColor.value.copy(lamp.light.color).multiplyScalar(lamp.light.visible ? lamp.light.intensity : 0)
    u.uLampCosOut.value = Math.cos(lamp.light.angle)
    u.uLampCosIn.value = Math.cos(lamp.light.angle * (1 - lamp.light.penumbra))
    u.uSunDir.value.copy(sun.position).normalize()
    u.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity)
    u.uSky.value.copy(sky.color).multiplyScalar(sky.intensity)
    u.uGround.value.copy(sky.groundColor).multiplyScalar(sky.intensity)
  }
}
