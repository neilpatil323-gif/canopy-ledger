import * as THREE from 'three'
import { SunLight } from 'three/addons/lights/SunLight.js'
import { SunLightShadow } from 'three/addons/lights/SunLightShadow.js'

/*
 * Sun shadows in two cascades, and sunbeams.
 *
 * three's own cascades follow the depth of the view. Here you circle one house, so a square around the point you look at
 * works better: the sharp cascade covers that square (smaller as you zoom in) and the wide one always covers the block.
 * The shader edit below picks the sharp map wherever it reaches and blends into the wide one at its edge.
 */
const FROM = 'vec4 shadowWorldPosition = vec4( vSunShadowWorldPosition.xyz', TO = 'return shadow;'
const PICK = `vec4 sp = vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * sunLightShadow.shadowNormalBias, 1.0 );
			vec4 nc = sunShadowMatrix[ shadowIndex * SUN_LIGHT_CASCADES ] * sp, wc = sunShadowMatrix[ shadowIndex * SUN_LIGHT_CASCADES + 1 ] * sp;
			vec2 ne = vec2( nc.x * 2.0, nc.y ), we = vec2( wc.x * 2.0 - 1.0, wc.y );
			ne = min( ne, 1.0 - ne ); we = min( we, 1.0 - we );
			float w = nc.z < 1.0 ? smoothstep( 0.01, 0.09, min( ne.x, ne.y ) ) : 0.0, wide = 1.0, sharp = 1.0;
			if ( w < 1.0 && min( we.x, we.y ) > 0.0 ) wide = getShadow( shadowMap, sunLightShadow.shadowMapSize, sunLightShadow.shadowIntensity, sunLightShadow.shadowBias, sunLightShadow.shadowRadius, wc );
			if ( w > 0.0 ) sharp = getShadow( shadowMap, sunLightShadow.shadowMapSize, sunLightShadow.shadowIntensity, sunLightShadow.shadowBias, sunLightShadow.shadowRadius, nc );
			return mix( wide, sharp, w );`

/** The edited shader text, or null if this version of three no longer has the lines it replaces. */
export function pickCascadeByPlace(chunk: string): string | null {
  const start = chunk.indexOf('float getSunShadow('), i = chunk.indexOf(FROM, start), j = chunk.indexOf(TO, i)
  return start < 0 || i < 0 || j < 0 ? null : chunk.slice(0, i) + PICK + chunk.slice(j + TO.length)
}
const edited = pickCascadeByPlace(THREE.ShaderChunk.shadowmap_pars_fragment)
if (edited) THREE.ShaderChunk.shadowmap_pars_fragment = edited

const WIDE = 170 // half-width of the wide cascade (m)

type Internals = { _cameras: THREE.OrthographicCamera[]; _matrices: THREE.Matrix4[]; _frustums: THREE.Frustum[]; _viewports: THREE.Vector4[]; _updateMatrix: (c: THREE.Camera, m: THREE.Matrix4, f: THREE.Frustum, v: THREE.Vector4) => void }

class PlaceShadow extends SunLightShadow {
  focus = new THREE.Vector3()
  reach = 100
  override updateMatrices(light: THREE.Light, viewCamera?: THREE.Camera) {
    if (!edited) { super.updateMatrices(light, viewCamera); return }
    const me = this as unknown as Internals, dir = new THREE.Vector3().setFromMatrixPosition(light.matrixWorld).normalize(), pad = 5 / this.mapSize.x
    for (const [i, at, half] of [[0, this.focus, this.reach], [1, new THREE.Vector3(), WIDE]] as const) {
      me._viewports[i].set(i + pad, pad, 1 - 2 * pad, 1 - 2 * pad)
      const c = me._cameras[i]
      c.position.copy(at).addScaledVector(dir, 220)
      c.up.set(0, Math.abs(dir.y) > 0.99 ? 0 : 1, Math.abs(dir.y) > 0.99 ? 1 : 0)
      c.lookAt(at)
      c.left = -half; c.right = half; c.top = half; c.bottom = -half; c.near = 1; c.far = 460
      c.updateProjectionMatrix()
      c.updateMatrixWorld()
      me._updateMatrix(c, me._matrices[i], me._frustums[i], me._viewports[i])
    }
  }
}

export type HomeSun = SunLight & { shadow: PlaceShadow }

export function homeSun(mapSize: number): HomeSun {
  const sun = new SunLight('#fffaf0', 1.15) as HomeSun
  sun.shadow = new PlaceShadow()
  sun.castShadow = true
  sun.shadow.mapSize.set(mapSize, mapSize)
  sun.shadow.radius = 2.5
  sun.shadow.bias = -0.0002
  sun.shadow.normalBias = 0.07
  return sun
}

/** Keep the sharp cascade on what is being looked at. True when it moved, so the shadows need redrawing. */
export function followView(sun: HomeSun, target: THREE.Vector3, distance: number): boolean {
  const s = sun.shadow, reach = THREE.MathUtils.clamp(distance * 0.6, 14, 130)
  if (s.focus.distanceTo(target) < s.reach * 0.15 && reach / s.reach < 1.2 && s.reach / reach < 1.2) return false
  s.focus.copy(target); s.reach = reach
  return true
}

/**
 * Sunbeams: light streaming past trees and roofs when you look toward a low sun. The scene's depth is drawn small, the open
 * sky in it is smeared away from the sun, and the result is added over the picture. Costs nothing unless the sun is in view.
 */
export class SunBeams {
  private rt = new THREE.WebGLRenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) })
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private scene = new THREE.Scene()
  private at = new THREE.Vector3()
  private mat = new THREE.ShaderMaterial({
    uniforms: { depth: { value: this.rt.depthTexture }, sun: { value: new THREE.Vector2() }, power: { value: 0 }, aspect: { value: 1 }, tint: { value: new THREE.Color() } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `varying vec2 vUv; uniform sampler2D depth; uniform vec2 sun; uniform float power; uniform float aspect; uniform vec3 tint;
void main() {
  const int N = 48;
  vec2 stepv = (sun - vUv) / float(N) * 0.92;
  vec2 p = vUv + stepv * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float acc = 0.0, w = 1.0, sum = 0.0;
  for (int i = 0; i < N; i++) {
    vec2 q = clamp(p, 0.002, 0.998), off = (p - sun) * vec2(aspect, 1.0);
    acc += step(0.99999, texture2D(depth, q).r) * exp(-dot(off, off) * 5.0) * w;
    sum += w; w *= 0.975; p += stepv;
  }
  vec2 d = (vUv - sun) * vec2(aspect, 1.0);
  float beam = acc / sum, fall = exp(-dot(d, d) * 0.9), sky = step(0.99999, texture2D(depth, vUv).r), disc = sky * exp(-dot(d, d) * 260.0);
  gl_FragColor = vec4(tint * (beam * fall * mix(0.55, 0.25, sky) + disc * 0.8) * power, 1.0);
}`,
    blending: THREE.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  })
  constructor() {
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat)
    quad.frustumCulled = false
    this.scene.add(quad)
  }
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, dir: THREE.Vector3, elevationDeg: number, hide: THREE.Object3D[]) {
    const ramp = (a: number, b: number, v: number) => THREE.MathUtils.smoothstep(v, a, b)
    const low = ramp(-1, 3, elevationDeg) * (1 - ramp(16, 36, elevationDeg))
    if (low <= 0) return
    this.at.copy(dir).multiplyScalar(1000).add(camera.position).applyMatrix4(camera.matrixWorldInverse)
    if (this.at.z > -50) return // the sun is behind the viewer
    this.at.applyMatrix4(camera.projectionMatrix)
    const power = low * (1 - ramp(1.1, 2.2, Math.max(Math.abs(this.at.x), Math.abs(this.at.y))))
    if (power < 0.02) return
    const size = renderer.getDrawingBufferSize(new THREE.Vector2()), w = Math.ceil(size.x / 2), h = Math.ceil(size.y / 2)
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h)
    const was = hide.map(o => o.visible), auto = renderer.autoClear
    hide.forEach(o => { o.visible = false })
    renderer.setRenderTarget(this.rt)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    hide.forEach((o, i) => { o.visible = was[i] })
    const u = this.mat.uniforms
    u.sun.value.set(this.at.x / 2 + 0.5, this.at.y / 2 + 0.5); u.power.value = power; u.aspect.value = camera.aspect
    u.tint.value.set(elevationDeg < 12 ? '#ffc98a' : '#ffe6bd')
    renderer.autoClear = false
    renderer.render(this.scene, this.cam)
    renderer.autoClear = auto
  }
  dispose() { this.rt.depthTexture?.dispose(); this.rt.dispose(); this.mat.dispose() }
}
