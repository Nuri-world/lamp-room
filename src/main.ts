import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import GUI from 'lil-gui'
import { SparkRenderer } from '@sparkjsdev/spark'
import { Lamp } from './lamp'
import { Vase } from './vase'

// ───────── 1. 화면 준비 (OpenGL의 창 + 컨텍스트) ─────────
document.body.style.margin = '0'
document.body.style.overflow = 'hidden'
document.body.innerHTML = ''

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)) // 휴대폰에서 너무 무겁지 않게 제한
renderer.shadowMap.enabled = true
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.appendChild(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color('#2a2522')

// ───────── 2. 카메라 (projection + view 행렬) ─────────
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50)
const portrait = window.innerWidth < window.innerHeight
const controls = new OrbitControls(camera, renderer.domElement)
controls.target.set(portrait ? 0.7 : 0.95, 0.65, -0.3)
controls.enableDamping = true
controls.maxPolarAngle = Math.PI / 2 - 0.05 // 바닥 아래로 못 내려가게
controls.minDistance = 0.8
controls.maxDistance = 7

// ───────── 3. 방 (단위: 미터) ─────────
function addPlane(w: number, h: number, color: string) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ color, roughness: 0.9 }),
  )
  mesh.receiveShadow = true
  scene.add(mesh)
  return mesh
}
const floor = addPlane(8, 8, '#a47b55')
floor.rotation.x = -Math.PI / 2
const backWall = addPlane(8, 3.2, '#e6ddd0')
backWall.position.set(0, 1.6, -1.2)
const leftWall = addPlane(8, 3.2, '#ddd2c3')
leftWall.position.set(-3, 1.6, 2.8)
leftWall.rotation.y = Math.PI / 2

// ───────── 4. 코드로 만드는 소파 ─────────
const sofaParams = {
  width: 2.0,
  depth: 0.9,
  seats: 2,
  armHeight: 0.6,
  radius: 0.07,
  color: '#5f7f78',
}
const fabric = new THREE.MeshStandardMaterial({ color: sofaParams.color, roughness: 0.95 })
const wood = new THREE.MeshStandardMaterial({ color: '#4a3222', roughness: 0.6 })
const sofa = new THREE.Group()
sofa.position.set(-0.15, 0, -0.55)
scene.add(sofa)

// 모서리가 둥근 상자 하나를 소파에 추가. (x, y, z)는 상자의 중심
function addBox(w: number, h: number, d: number, x: number, y: number, z: number) {
  const r = Math.min(sofaParams.radius, w / 2, h / 2, d / 2) * 0.99
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 6, r), fabric)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  sofa.add(mesh)
}

function buildSofa() {
  // 이전 소파를 지우고 GPU 메모리도 해제 (glDeleteBuffers와 같은 역할)
  for (const child of [...sofa.children]) {
    ;(child as THREE.Mesh).geometry.dispose()
    sofa.remove(child)
  }

  const { width, depth, seats, armHeight } = sofaParams
  const leg = 0.1 // 다리 높이
  const base = 0.2 // 받침 두께
  const arm = 0.18 // 팔걸이 두께
  const back = 0.2 // 등받이 두께
  const inner = width - arm * 2 // 팔걸이 사이 폭

  addBox(inner, base, depth, 0, leg + base / 2, 0) // 받침
  addBox(inner, 0.72, back, 0, leg + 0.36, -depth / 2 + back / 2) // 등받이
  for (const side of [-1, 1]) {
    addBox(arm, armHeight - leg, depth, side * (width - arm) / 2, (armHeight + leg) / 2, 0) // 팔걸이
  }

  // 좌석 수에 맞춰 쿠션 폭을 자동으로 계산
  const cushion = inner / seats
  const seatDepth = depth - back
  for (let i = 0; i < seats; i++) {
    const x = -inner / 2 + cushion * (i + 0.5)
    addBox(cushion - 0.01, 0.18, seatDepth, x, leg + base + 0.09, back / 2)
    addBox(cushion - 0.03, 0.4, 0.16, x, leg + base + 0.37, -depth / 2 + back + 0.08)
  }

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.018, leg, 16), wood)
      mesh.position.set(sx * (width / 2 - 0.09), leg / 2, sz * (depth / 2 - 0.09))
      mesh.castShadow = true
      sofa.add(mesh)
    }
  }
}
buildSofa()

// ───────── 5. 협탁과 3DGS 스탠드 ─────────
const TABLE_HEIGHT = 0.52
const table = new THREE.Group()
table.position.set(1.42, 0, -0.5)
scene.add(table)
function addTablePart(radius: number, height: number, y: number) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 48), wood)
  mesh.position.y = y
  mesh.castShadow = true
  mesh.receiveShadow = true
  table.add(mesh)
}
addTablePart(0.27, 0.03, TABLE_HEIGHT - 0.015) // 상판
addTablePart(0.025, TABLE_HEIGHT - 0.05, (TABLE_HEIGHT - 0.01) / 2) // 기둥
addTablePart(0.17, 0.02, 0.01) // 받침

scene.add(new SparkRenderer({ renderer })) // 3DGS를 그려 주는 렌더러
const lamp = new Lamp(import.meta.env.BASE_URL + 'lamp.ply')
lamp.position.y = TABLE_HEIGHT
lamp.rotation.y = THREE.MathUtils.degToRad(200)
table.add(lamp)

// SDF 화병 (수식 + 레이마칭)
const vase = new Vase()
vase.position.set(0.72, 0, 0.42)
scene.add(vase)

// ───────── 6. 방 조명 ─────────
const ambient = new THREE.HemisphereLight('#fff4e5', '#6b5644', 0.55)
scene.add(ambient)

// 창문에서 들어오는 약한 빛. 스탠드를 꺼도 가구 그림자가 남는다
const windowLight = new THREE.DirectionalLight('#cfdcff', 0.5)
windowLight.position.set(2.5, 4, 3)
windowLight.castShadow = true
windowLight.shadow.mapSize.set(2048, 2048)
windowLight.shadow.normalBias = 0.02
windowLight.shadow.radius = 6
scene.add(windowLight)

const lightParams = { on: true, color: '#ffdcb5', room: 1 }
function updateLight() {
  lamp.setOn(lightParams.on)
  lamp.light.color.set(lightParams.color)
  ambient.intensity = 0.8 * lightParams.room
  windowLight.intensity = 0.8 * lightParams.room
  lamp.setShade(Math.min(1, 0.3 + 0.25 * lightParams.room + (lightParams.on ? 0.3 : 0)))
}
updateLight()

// ───────── 7. 조절 패널 ─────────
const gui = new GUI({ title: '거실 꾸미기' })
const sofaFolder = gui.addFolder('소파')
sofaFolder.add(sofaParams, 'width', 1.2, 3, 0.05).name('폭 (m)').onChange(buildSofa)
sofaFolder.add(sofaParams, 'depth', 0.7, 1.2, 0.05).name('깊이 (m)').onChange(buildSofa)
sofaFolder.add(sofaParams, 'seats', 1, 4, 1).name('좌석 수').onChange(buildSofa)
sofaFolder.add(sofaParams, 'armHeight', 0.35, 0.8, 0.01).name('팔걸이 높이').onChange(buildSofa)
sofaFolder.add(sofaParams, 'radius', 0.01, 0.09, 0.005).name('모서리 곡률').onChange(buildSofa)
sofaFolder.addColor(sofaParams, 'color').name('색').onChange((c: string) => fabric.color.set(c))

const lampFolder = gui.addFolder('스탠드 (3DGS)')
const pose = () => lamp.applyPose()
lampFolder.add(lamp.pose, 'curve', -60, 60, 1).name('목 휘기 (°)').onChange(pose).listen()
lampFolder.add(lamp.pose, 'lean', -25, 40, 1).name('목 기울기 (°)').onChange(pose).listen()
lampFolder.add(lamp.pose, 'head', -60, 60, 1).name('머리 각도 (°)').onChange(pose).listen()
const turn = { angle: 200 }
lampFolder.add(turn, 'angle', 0, 360, 1).name('방향 (°)').onChange((v: number) => (lamp.rotation.y = THREE.MathUtils.degToRad(v)))
const motion = { auto: false }
lampFolder.add(motion, 'auto').name('자동으로 움직이기')

const vaseFolder = gui.addFolder('화병 (SDF)')
const vaseParams = { twist: 150, start: 0.3, end: 0.85, color: '#d9e2e6' }
const updateTwist = () => vase.setTwist(vaseParams.twist, vaseParams.start, vaseParams.end)
updateTwist()
vaseFolder.add(vaseParams, 'twist', -270, 270, 1).name('비틀기 (°)').onChange(updateTwist)
vaseFolder.add(vaseParams, 'start', 0, 0.65, 0.01).name('비틀기 시작 높이').onChange(updateTwist)
vaseFolder.add(vaseParams, 'end', 0.35, 1, 0.01).name('비틀기 끝 높이').onChange(updateTwist)
vaseFolder.add(vase.material.uniforms.uBlend, 'value', 0.01, 0.2, 0.005).name('블렌딩')
vaseFolder.add(vase.material.uniforms.uFlute, 'value', 0, 0.008, 0.0005).name('골 깊이')
vaseFolder.addColor(vaseParams, 'color').name('색').onChange((c: string) => vase.material.uniforms.uColor.value.set(c))

const lightFolder = gui.addFolder('조명')
lightFolder.add(lightParams, 'on').name('스탠드 켜기').onChange(updateLight)
lightFolder.add(lamp.light, 'intensity', 0, 40, 0.5).name('밝기')
lightFolder.addColor(lightParams, 'color').name('빛 색').onChange(updateLight)
lightFolder.add(lightParams, 'room', 0, 3, 0.05).name('방 밝기').onChange(updateLight)

// ───────── 8. 화면 크기 맞추기 + 렌더 루프 ─────────
function resize() {
  const w = window.innerWidth
  const h = window.innerHeight
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  renderer.setSize(w, h)
}
window.addEventListener('resize', resize)
resize()

// 세로로 긴 휴대폰 화면에서는 카메라를 뒤로 빼고 패널을 접어 둠
camera.position.set(1.5, 1.3, portrait ? 5.8 : 2.7)
if (portrait) gui.close()

renderer.setAnimationLoop((time) => {
  if (motion.auto) {
    lamp.pose.curve = 35 * Math.sin(time * 0.0012)
    lamp.pose.head = 25 * Math.sin(time * 0.0017)
    lamp.applyPose()
  }
  controls.update()
  vase.update(camera, lamp, windowLight, ambient)
  renderer.render(scene, camera)
})
