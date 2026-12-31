import * as THREE from 'three'
import { SplatMesh } from '@sparkjsdev/spark'

// 직접 촬영해 3D Gaussian Splatting으로 복원한 스탠드.
// 가우시안의 "위치"와 "회전"을 함께 바꿔서 관절을 꺾고 목을 휜다.
// 좌표계: 원점 = 받침 바닥 중심, +Y = 위, +X = 머리가 뻗은 방향, 관절 축 = Z

const JOINT_LOW = new THREE.Vector2(-0.0566, 0.0651) // 받침과 목 사이 관절
const JOINT_HIGH = new THREE.Vector2(-0.0922, 0.4634) // 목과 머리 사이 관절
const HEAD_CENTER = new THREE.Vector2(0.078, 0.511)
const HEAD_SLOPE = 0.208 // 촬영했을 때 머리가 들려 있던 각도 (라디안)

const NECK_LENGTH = JOINT_LOW.distanceTo(JOINT_HIGH)
const along = JOINT_HIGH.clone().sub(JOINT_LOW).normalize() // 목을 따라 올라가는 방향
const across = new THREE.Vector2(along.y, -along.x) // 목에 수직, 머리 쪽을 향하는 방향

const BASE = 0
const NECK = 1
const HEAD = 2

// 이 가우시안은 받침, 목, 머리 중 어디에 속할까?
function partOf(x: number, y: number) {
  const headLine = 0.4946 + 0.211 * x // 옆에서 본 머리의 중심선
  if (y > 0.4 && Math.abs(y - headLine) < 0.0145) return HEAD
  const h = (x - JOINT_LOW.x) * along.x + (y - JOINT_LOW.y) * along.y
  const u = (x - JOINT_LOW.x) * across.x + (y - JOINT_LOW.y) * across.y
  if (h > -0.01 && Math.abs(u) < 0.03) return NECK
  return BASE
}

export class Lamp extends THREE.Group {
  // 조절 값 (도 단위)
  pose = { lean: 0, curve: 0, head: 0 }
  light = new THREE.SpotLight('#ffdcb5', 14, 0, 1.15, 0.9, 2)

  private splat: SplatMesh
  private total = 0
  private part = new Uint8Array(0)
  private rest = new Float32Array(0) // 원래 상태: 위치3 + 크기3 + 회전4 + 불투명도1 + 색3
  private headAnchor = new THREE.Object3D()
  private panel: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  private neckShadows: THREE.Mesh[] = []

  constructor(url: string) {
    super()
    this.splat = new SplatMesh({ url })
    this.add(this.splat)

    // 머리 아래의 LED 판과 실제 조명. headAnchor를 돌리면 빛의 방향도 같이 돌아간다
    this.panel = new THREE.Mesh(
      new THREE.PlaneGeometry(0.27, 0.05),
      new THREE.MeshBasicMaterial({ color: '#fff1dc' }),
    )
    this.panel.rotation.x = Math.PI / 2
    this.panel.position.y = -0.0125
    this.light.position.y = -0.02
    this.light.target.position.y = -1
    this.light.castShadow = true
    this.light.shadow.mapSize.set(2048, 2048)
    this.light.shadow.camera.near = 0.02
    this.light.shadow.camera.far = 8
    this.light.shadow.bias = -0.001
    this.light.shadow.normalBias = 0.01
    this.light.shadow.radius = 5
    this.headAnchor.add(this.panel, this.light, this.light.target)
    this.add(this.headAnchor)

    // 가우시안은 그림자를 만들지 못해서, 보이지 않는 상자가 대신 그림자를 만든다
    const hidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    const shadowBox = (w: number, h: number, d: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), hidden)
      mesh.castShadow = true
      return mesh
    }
    const headShadow = shadowBox(0.4, 0.012, 0.07)
    this.headAnchor.add(headShadow)
    for (let i = 0; i < 8; i++) {
      const mesh = shadowBox(0.02, NECK_LENGTH / 8 + 0.004, 0.065)
      this.neckShadows.push(mesh)
      this.add(mesh)
    }
    const baseShadow = shadowBox(0.2, 0.012, 0.18)
    baseShadow.position.y = 0.006
    this.add(baseShadow)

    this.applyPose()
    this.splat.initialized.then(() => this.saveRestPose())
  }

  // 불러온 원래 상태를 저장해 두고, 항상 여기서부터 다시 계산한다 (오차가 쌓이지 않도록)
  private saveRestPose() {
    this.total = this.splat.packedSplats!.numSplats
    this.rest = new Float32Array(this.total * 14)
    this.part = new Uint8Array(this.total)
    this.splat.forEachSplat((i, center, scales, q, opacity, color) => {
      this.rest.set(
        [center.x, center.y, center.z, scales.x, scales.y, scales.z, q.x, q.y, q.z, q.w, opacity, color.r, color.g, color.b],
        i * 14,
      )
      this.part[i] = partOf(center.x, center.y)
    })
    this.applyPose()
  }

  // 점 (x, y)가 자세에 따라 어디로 가는지 계산하고, 회전한 각도를 돌려준다
  private deform(x: number, y: number, part: number, out: THREE.Vector2) {
    if (part === BASE) {
      out.set(x, y)
      return 0
    }
    const lean = THREE.MathUtils.degToRad(this.pose.lean)
    const curve = THREE.MathUtils.degToRad(this.pose.curve)
    const head = THREE.MathUtils.degToRad(this.pose.head)
    let angle = 0
    out.set(x, y)

    // (1) 머리: 위쪽 관절을 중심으로 회전
    if (part === HEAD) {
      out.rotateAround(JOINT_HIGH, -head)
      angle -= head
    }

    // (2) 목 휘기: 길이는 그대로 두고 직선을 원호로 바꾼다
    out.sub(JOINT_LOW)
    const h = out.dot(along) // 관절에서 목을 따라 올라간 거리
    const u = out.dot(across) // 목 중심선에서 떨어진 거리
    const t = part === HEAD ? 1 : THREE.MathUtils.clamp(h / NECK_LENGTH, 0, 1)
    const a = curve * t // 이 높이에서 휜 각도
    const s = NECK_LENGTH * t
    const rest = h - s // 휘는 구간을 벗어난 나머지는 곧게 이어진다
    const arcAlong = Math.abs(curve) < 1e-4 ? s : (NECK_LENGTH / curve) * Math.sin(a)
    const arcAcross = Math.abs(curve) < 1e-4 ? 0 : (NECK_LENGTH / curve) * (1 - Math.cos(a))
    const v = arcAlong + rest * Math.cos(a) - u * Math.sin(a)
    const w = arcAcross + rest * Math.sin(a) + u * Math.cos(a)
    out.set(along.x * v + across.x * w, along.y * v + across.y * w).add(JOINT_LOW)
    angle -= a

    // (3) 목 기울이기: 아래쪽 관절을 중심으로 회전
    out.rotateAround(JOINT_LOW, -lean)
    return angle - lean
  }

  applyPose() {
    const p = new THREE.Vector2()

    // 조명과 그림자 상자 옮기기
    this.headAnchor.rotation.z = HEAD_SLOPE + this.deform(HEAD_CENTER.x, HEAD_CENTER.y, HEAD, p)
    this.headAnchor.position.set(p.x, p.y, 0.003)
    this.neckShadows.forEach((mesh, i) => {
      const c = JOINT_LOW.clone().addScaledVector(along, (NECK_LENGTH * (i + 0.5)) / 8)
      const angle = this.deform(c.x, c.y, NECK, p)
      mesh.position.set(p.x, p.y, 0)
      mesh.rotation.z = Math.atan2(-along.x, along.y) + angle
    })

    if (this.total === 0) return // 아직 파일을 불러오는 중

    // 가우시안 하나하나의 위치와 회전 바꾸기
    const r = this.rest
    const center = new THREE.Vector3()
    const scales = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const turn = new THREE.Quaternion()
    const color = new THREE.Color()
    const zAxis = new THREE.Vector3(0, 0, 1)
    const packed = this.splat.packedSplats!
    for (let i = 0; i < this.total; i++) {
      if (this.part[i] === BASE) continue
      const k = i * 14
      const angle = this.deform(r[k], r[k + 1], this.part[i], p)
      center.set(p.x, p.y, r[k + 2])
      scales.set(r[k + 3], r[k + 4], r[k + 5])
      // 위치만 옮기면 타원체가 원래 방향을 보고 있어 표면이 거칠어진다. 그래서 같이 돌려 준다
      turn.setFromAxisAngle(zAxis, angle)
      q.set(r[k + 6], r[k + 7], r[k + 8], r[k + 9]).premultiply(turn)
      color.setRGB(r[k + 11], r[k + 12], r[k + 13], THREE.LinearSRGBColorSpace)
      packed.setSplat(i, center, scales, q, r[k + 10], color)
    }
    packed.needsUpdate = true
    this.splat.updateVersion()
  }

  // 가우시안 색에는 촬영 당시의 밝기가 굳어 있어서, 전체 밝기만 방에 맞춰 조절한다
  setShade(value: number) {
    this.splat.recolor.setRGB(value, value * 0.97, value * 0.92, THREE.LinearSRGBColorSpace)
  }

  setOn(on: boolean) {
    this.light.visible = on
    this.panel.material.color.set(on ? '#fff1dc' : '#6d6a66')
  }
}
