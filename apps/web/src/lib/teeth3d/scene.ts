import type { ChartEntry, ToothAdjustment, ToothPosition } from '@dental/contracts';
import {
  BackSide,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  Quaternion,
  Raycaster,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { lookOf } from '../finding-looks';
import { adjustedShape, dragged, turnAxis } from './adjust';
import { toothAppearance } from './appearance';
import {
  half,
  implantGeometry,
  markPlaces,
  paintedTooth,
  postGeometry,
  rootFillingGeometries,
} from './geometry';
import { isPatientRight, isUpper, TEETH, toothObjectName } from './layout';
import type { TeethModel, ToothShape } from './model';
import { placing, type DragMode } from './placing';

/** The 3D drawing itself, without React. It draws only when something changes. */

export const VIEWS = ['front', 'right', 'left', 'upper', 'lower'] as const;
export type TeethView = (typeof VIEWS)[number];

/** What the camera looks at, and from where. A long lens keeps the teeth in proportion. */
const CENTRE = new Vector3(0, 1, 0);
const DISTANCE = 230;
const CAMERA: Record<TeethView, [number, number, number]> = {
  front: [0, 0.03, 1],
  // The patient's right is on the viewer's left.
  right: [-1, 0.03, 0.22],
  left: [1, 0.03, 0.22],
  upper: [0, -1, 0.05],
  lower: [0, 1, 0.05],
};

/** A press that moves further than this many pixels turns the model instead of choosing. */
const CLICK_SLOP = 6;
/** How much nearer the model comes while one tooth is adjusted. */
const CLOSER = 2.4;
/** Pixels between a tooth and its callout. */
const POINTER = 12;

/** Bone like frosted glass: clear where it faces the viewer, denser towards its edges. */
const BONE = {
  uniforms: { colour: { value: new Color('#a6bfd8') } },
  vertexShader: `
    varying vec3 vNormal2;
    varying vec3 vView;
    varying float vHeight;
    void main() {
      vec4 view = modelViewMatrix * vec4(position, 1.0);
      vNormal2 = normalize(normalMatrix * normal);
      vView = normalize(-view.xyz);
      vHeight = position.y;
      gl_Position = projectionMatrix * view;
    }`,
  fragmentShader: `
    uniform vec3 colour;
    varying vec3 vNormal2;
    varying vec3 vView;
    varying float vHeight;
    void main() {
      float edge = 1.0 - abs(dot(normalize(vNormal2), normalize(vView)));
      // The jaws fade out where the picture stops being about teeth.
      float fade = 1.0 - smoothstep(24.0, 44.0, vHeight);
      float alpha = (0.24 + 0.6 * pow(edge, 2.0)) * fade;
      gl_FragColor = vec4(mix(colour, vec3(1.0), 0.45 * (1.0 - edge)), alpha);
      #include <colorspace_fragment>
    }`,
  transparent: true,
  depthWrite: false,
};

export interface TeethSceneOptions {
  onPick: (tooth: string) => void;
  /** The tooth that may be adjusted was dragged: the change since the drag began. */
  onDrag?: (change: Partial<ToothAdjustment>, first: boolean) => void;
}

export class TeethScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(20, 1, 10, 600);
  private readonly controls: OrbitControls;
  private readonly arches = { upper: new Group(), lower: new Group() };
  private readonly bones: Mesh[] = [];
  private readonly resizeObserver: ResizeObserver;
  private entries: ChartEntry[] | null = null;
  private positions: readonly ToothPosition[] = [];
  private callouts: ReadonlyMap<string, HTMLElement> = new Map();
  private selected: string | null = null;
  private hovered: string | null = null;
  private numbers = true;
  private frame = 0;
  private pressed: { x: number; y: number } | null = null;
  private adjusting: { tooth: string; mode: DragMode } | null = null;
  private held: { x: number; y: number; first: boolean } | null = null;

  /** Throws when the browser has no WebGL. */
  constructor(
    private readonly container: HTMLElement,
    private readonly model: TeethModel,
    private readonly options: TeethSceneOptions
  ) {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    // The model is described by the text around it.
    canvas.setAttribute('aria-hidden', 'true');
    container.append(canvas);

    this.renderer.toneMapping = NeutralToneMapping;
    // A soft studio around the teeth gives enamel its shine without an image file.
    const studio = new PMREMGenerator(this.renderer);
    this.scene.environment = studio.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.78;
    studio.dispose();
    const key = new DirectionalLight('#ffffff', 1.5);
    key.position.set(50, 90, 30);
    key.target.position.z = -DISTANCE;
    const fill = new DirectionalLight('#eef2ff', 0.5);
    fill.position.set(-90, -40, 0);
    fill.target.position.z = -DISTANCE;
    // The lamps move with the viewer, so every side is as bright as the front.
    this.camera.add(key, key.target, fill, fill.target);
    this.scene.add(this.camera);
    for (const name of ['upper', 'lower'] as const) {
      const arch = this.arches[name];
      const geometry = this.model.jaws[name];
      // The first only claims the depth, so that one layer of bone shows and not all behind it.
      const front = new Mesh(
        geometry,
        new MeshBasicMaterial({ colorWrite: false, transparent: true })
      );
      const bone = new Mesh(geometry, new ShaderMaterial(BONE));
      [front, bone].forEach((mesh, order) => {
        mesh.name = 'Bone';
        mesh.renderOrder = 2 + order;
        this.bones.push(mesh);
        arch.add(mesh);
      });
      this.scene.add(arch);
    }

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.copy(CENTRE);
    this.controls.enablePan = false;
    // The wheel keeps scrolling the page; the buttons zoom.
    this.controls.enableZoom = false;
    this.controls.addEventListener('change', this.draw);
    // A finger can still scroll the page up and down over the model.
    canvas.style.touchAction = 'pan-y';

    // Before the controls hear of it: a hand on the tooth must not turn the model.
    canvas.addEventListener('pointerdown', this.hold, { capture: true });
    canvas.addEventListener('pointerdown', this.pointerDown);
    canvas.addEventListener('pointerup', this.pointerUp);
    canvas.addEventListener('pointercancel', this.release);
    canvas.addEventListener('pointermove', this.pointerMove);
    canvas.addEventListener('pointerleave', this.pointerLeave);
    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(container);
    this.resize();
    this.setView('front');
  }

  setTeeth(entries: ChartEntry[], positions: readonly ToothPosition[]) {
    const stood = this.positions;
    const place = (list: readonly ToothPosition[], tooth: string) =>
      JSON.stringify(list.find((each) => each.tooth === tooth));
    const changed =
      this.entries === entries
        ? TEETH.filter((tooth) => place(stood, tooth) !== place(positions, tooth))
        : TEETH;
    this.entries = entries;
    this.positions = positions;
    for (const tooth of changed) this.rebuild(tooth);
    this.highlight();
  }

  setSelected(tooth: string | null) {
    this.selected = tooth;
    this.highlight();
  }

  /** Lets one tooth be dragged, and brings the side where it is seen best up close. */
  setAdjusting(tooth: string | null, mode: DragMode) {
    const before = this.adjusting?.tooth;
    this.adjusting = tooth ? { tooth, mode } : null;
    this.release();
    this.renderer.domElement.style.touchAction = tooth ? 'none' : 'pan-y';
    if (tooth && tooth !== before) {
      this.setView(Number(tooth[1]) <= 3 ? 'front' : isPatientRight(tooth) ? 'right' : 'left');
    } else if (before && !tooth) {
      // Back to the whole mouth, from the same side.
      this.camera.position.add(CENTRE).sub(this.controls.target);
      this.controls.target.copy(CENTRE);
      this.controls.update();
      this.fit();
      this.draw();
    }
  }

  /** Labels from the page, one per tooth, that follow their tooth on the screen. */
  setCallouts(callouts: ReadonlyMap<string, HTMLElement>) {
    this.callouts = callouts;
    this.draw();
  }

  setJaw(shown: boolean) {
    for (const bone of this.bones) bone.visible = shown;
    this.draw();
  }

  setNumbers(shown: boolean) {
    this.numbers = shown;
    this.draw();
  }

  setView(view: TeethView) {
    // Looking at the biting surfaces, the other arch would be in the way.
    this.arches.upper.visible = view !== 'lower';
    this.arches.lower.visible = view !== 'upper';
    this.controls.target.copy(this.look(view));
    this.fit();
    this.controls.update();
    this.draw();
  }

  /** Small still pictures from fixed sides, made with the same renderer. */
  thumbnails(views: readonly TeethView[], width: number, height: number): string[] {
    const { camera, renderer, arches } = this;
    const before = {
      position: camera.position.clone(),
      turned: camera.quaternion.clone(),
      zoom: camera.zoom,
      aspect: camera.aspect,
      upper: arches.upper.visible,
      lower: arches.lower.visible,
    };
    const page = document.createElement('canvas');
    page.width = width * 2;
    page.height = height * 2;
    const context = page.getContext('2d');
    if (!context) return [];
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    this.fit();
    const pictures = views.map((view) => {
      arches.upper.visible = view !== 'lower';
      arches.lower.visible = view !== 'upper';
      this.look(view);
      this.labels().forEach(({ label }) => (label.visible = false));
      renderer.render(this.scene, camera);
      context.clearRect(0, 0, page.width, page.height);
      context.drawImage(renderer.domElement, 0, 0, page.width, page.height);
      return page.toDataURL('image/png');
    });
    arches.upper.visible = before.upper;
    arches.lower.visible = before.lower;
    camera.position.copy(before.position);
    camera.quaternion.copy(before.turned);
    camera.aspect = before.aspect;
    camera.zoom = before.zoom;
    camera.updateProjectionMatrix();
    renderer.setSize(this.container.clientWidth, this.container.clientHeight);
    this.placeLabels();
    renderer.render(this.scene, camera);
    return pictures;
  }

  zoom(factor: number) {
    this.camera.zoom = Math.min(5, Math.max(0.7, this.camera.zoom * factor));
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    // The jaws belong to the shared model and stay for the next chart.
    for (const tooth of TEETH) {
      const group = this.scene.getObjectByName(toothObjectName(tooth));
      if (group) disposeAll(group);
    }
    for (const bone of this.bones) (bone.material as Material).dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private readonly draw = () => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.placeLabels();
      this.renderer.render(this.scene, this.camera);
      this.placeCallouts();
    });
  };

  private readonly resize = () => {
    const { clientWidth, clientHeight } = this.container;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight);
    this.camera.aspect = clientWidth / clientHeight;
    this.fit();
    this.draw();
  };

  /** Moves the camera and gives the point it looks at. */
  private look(view: TeethView): Vector3 {
    const target = CENTRE.clone();
    // Seen from below, the front teeth are at the top: leave room for their numbers.
    if (view === 'upper') target.z += 6;
    if (this.adjusting) target.copy(this.model.teeth.get(this.adjusting.tooth)!.neck);
    const from = new Vector3(...CAMERA[view]).setLength(DISTANCE);
    this.camera.position.copy(target).add(from);
    this.camera.lookAt(target);
    return target;
  }

  /** Steps back on narrow screens so that the whole arch stays in the picture. */
  private fit() {
    this.camera.zoom = Math.min(1.06, this.camera.aspect * 0.8);
    if (this.adjusting) this.camera.zoom = CLOSER;
    this.camera.updateProjectionMatrix();
  }

  private rebuild(tooth: string) {
    const arch = isUpper(tooth) ? this.arches.upper : this.arches.lower;
    const old = arch.getObjectByName(toothObjectName(tooth));
    if (old) {
      disposeAll(old);
      arch.remove(old);
    }
    const position = this.positions.find((each) => each.tooth === tooth);
    arch.add(buildTooth(this.model.teeth.get(tooth)!, this.entries ?? [], tooth, position));
  }

  /** The tooth as it is drawn, with what the dentist changed. */
  private shapeOf(tooth: string): ToothShape {
    const group = this.scene.getObjectByName(toothObjectName(tooth));
    return (group?.userData.shape as ToothShape | undefined) ?? this.model.teeth.get(tooth)!;
  }

  private highlight() {
    for (const tooth of TEETH) {
      const outline = this.scene
        .getObjectByName(toothObjectName(tooth))
        ?.children.find((child) => child.userData.outline) as
        Mesh<BufferGeometry, MeshBasicMaterial> | undefined;
      if (!outline) continue;
      outline.visible = tooth === this.selected || tooth === this.hovered;
      outline.material.color.set(tooth === this.selected ? '#176a9b' : '#89cff0');
    }
    this.draw();
  }

  /** The direction from the teeth to the viewer. */
  private eye() {
    return this.camera.position.clone().sub(this.controls.target).normalize();
  }

  /** Shows the numbers of the teeth that face the viewer, so those behind do not overlap them. */
  private placeLabels() {
    const eye = this.eye();
    const fromAbove = Math.abs(eye.y) > 0.75;
    for (const { tooth, label } of this.labels()) {
      const shape = this.shapeOf(tooth);
      // Beyond the root tip, or beside the crown when looking at the biting surfaces.
      label.position
        .copy(shape.occlusal)
        .multiplyScalar(fromAbove ? shape.crown : -shape.root - 3)
        .addScaledVector(shape.buccal, fromAbove ? shape.depth / 2 + 3.5 : 2);
      label.visible =
        this.numbers && !this.callouts.has(tooth) && (fromAbove || shape.buccal.dot(eye) > 0.5);
    }
  }

  private labels(): { tooth: string; label: Sprite }[] {
    return TEETH.flatMap((tooth) => {
      const label = this.scene
        .getObjectByName(toothObjectName(tooth))
        ?.children.find((child) => child instanceof Sprite);
      return label ? [{ tooth, label }] : [];
    });
  }

  /** Puts each callout beside its tooth, and moves the ones that would cover another away. */
  private placeCallouts() {
    const { clientWidth, clientHeight } = this.container;
    const eye = this.eye();
    const fromAbove = Math.abs(eye.y) > 0.75;
    const taken: { x: number; y: number; width: number; height: number }[] = [];
    const spots = [...this.callouts].flatMap(([tooth, element]) => {
      element.style.visibility = 'hidden';
      const arch = isUpper(tooth) ? this.arches.upper : this.arches.lower;
      const shape = this.shapeOf(tooth);
      const group = arch.getObjectByName(toothObjectName(tooth));
      if (!group || !arch.visible) return [];
      if (!fromAbove && shape.buccal.dot(eye) < 0.2) return [];
      const point = shape.buccal
        .clone()
        .multiplyScalar(shape.depth / 2)
        .addScaledVector(shape.occlusal, fromAbove ? shape.crown : 0);
      group.localToWorld(point).project(this.camera);
      return [
        {
          element,
          up: isUpper(tooth) || fromAbove,
          x: ((point.x + 1) / 2) * clientWidth,
          y: ((1 - point.y) / 2) * clientHeight,
        },
      ];
    });
    spots.sort((a, b) => a.x - b.x);
    for (const { element, up, x, y } of spots) {
      const [width, height] = [element.offsetWidth, element.offsetHeight];
      const box = {
        x: Math.min(clientWidth - width - 4, Math.max(4, x - width / 2)),
        y: up ? y - height - POINTER : y + POINTER,
        width,
        height,
      };
      const covers = () =>
        taken.some(
          (other) =>
            box.x < other.x + other.width + 6 &&
            other.x < box.x + width + 6 &&
            box.y < other.y + other.height + 6 &&
            other.y < box.y + height + 6
        );
      const inside = () => box.y >= 4 && box.y + height <= clientHeight - 4;
      while (covers() && inside()) box.y += up ? -8 : 8;
      // With no room left, the tooth keeps its colour and the text beside the model names it.
      if (covers() || !inside()) continue;
      taken.push(box);
      element.style.visibility = 'visible';
      element.dataset.side = up ? 'above' : 'below';
      element.style.setProperty('--point', `${Math.round(x - box.x)}px`);
      const stem = Math.round(up ? y - box.y - height : box.y - y);
      element.style.setProperty('--stem', `${stem}px`);
      // A long pointer passes behind the labels it crosses.
      element.style.zIndex = String(Math.max(0, 1000 - stem));
      element.style.transform = `translate(${Math.round(box.x)}px, ${Math.round(box.y)}px)`;
    }
  }

  private toothAt(event: PointerEvent): string | null {
    const box = this.renderer.domElement.getBoundingClientRect();
    const pointer = new Vector2(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      1 - ((event.clientY - box.top) / box.height) * 2
    );
    const ray = new Raycaster();
    ray.setFromCamera(pointer, this.camera);
    const shown = Object.values(this.arches).filter((arch) => arch.visible);
    for (const hit of ray.intersectObjects(shown)) {
      if (!hit.object.visible || hit.object.userData.outline) continue;
      const tooth: unknown = hit.object.parent?.userData.tooth;
      if (typeof tooth === 'string') return tooth;
    }
    return null;
  }

  private readonly hold = (event: PointerEvent) => {
    if (!this.adjusting || !event.isPrimary || event.button !== 0) return;
    if (this.toothAt(event) !== this.adjusting.tooth) return;
    this.held = { x: event.clientX, y: event.clientY, first: true };
    this.controls.enabled = false;
    this.renderer.domElement.setPointerCapture(event.pointerId);
  };

  private readonly release = () => {
    this.held = null;
    this.controls.enabled = true;
  };

  private drag(event: PointerEvent, held: NonNullable<typeof this.held>) {
    const { tooth, mode } = this.adjusting!;
    const { camera } = this;
    const height = 2 * DISTANCE * Math.tan((camera.fov * Math.PI) / 360);
    const change = dragged(
      mode,
      this.model.teeth.get(tooth)!,
      { x: event.clientX - held.x, y: held.y - event.clientY },
      {
        right: new Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
        up: new Vector3(0, 1, 0).applyQuaternion(camera.quaternion),
        eye: this.eye(),
        millimetresPerPixel: height / camera.zoom / this.container.clientHeight,
      }
    );
    this.options.onDrag?.(change, held.first);
    held.first = false;
  }

  private readonly pointerDown = (event: PointerEvent) => {
    this.pressed = { x: event.clientX, y: event.clientY };
  };

  private readonly pointerUp = (event: PointerEvent) => {
    const from = this.pressed;
    this.pressed = null;
    if (this.held) return this.release();
    if (!from || Math.hypot(event.clientX - from.x, event.clientY - from.y) > CLICK_SLOP) return;
    const tooth = this.toothAt(event);
    if (tooth) this.options.onPick(tooth);
  };

  private readonly pointerMove = (event: PointerEvent) => {
    if (this.held) return this.drag(event, this.held);
    if (event.pointerType !== 'mouse' || this.pressed) return;
    this.hover(this.toothAt(event));
  };

  private readonly pointerLeave = () => this.hover(null);

  private hover(tooth: string | null) {
    if (tooth === this.hovered) return;
    this.hovered = tooth;
    this.renderer.domElement.style.cursor = tooth ? 'pointer' : 'grab';
    this.highlight();
  }
}

/** One tooth as a named group: Tooth_16 holds its shape, what was done to it and its number. */
export function buildTooth(
  typical: ToothShape,
  entries: ChartEntry[],
  tooth: string,
  position?: ToothPosition
): Group {
  const look = toothAppearance(entries, tooth);
  const gone = look.body === 'missing' || look.body === 'hanging';
  const shape = gone ? typical : adjustedShape(typical, position);
  const group = new Group();
  group.name = toothObjectName(tooth);
  group.userData = { tooth, body: look.body, shape };
  group.position.copy(shape.neck);

  const add = (geometry: BufferGeometry, material: Material, part: string) => {
    const mesh = new Mesh(geometry, material);
    mesh.userData.part = part;
    group.add(mesh);
    return mesh;
  };
  const enamel = (options = {}) =>
    new MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.38,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25,
      ...options,
    });
  const glass = { transparent: true, depthWrite: false };

  const whole = paintedTooth(shape, look);
  const crownOnly = () => add(half(shape, whole, 'crown'), enamel({ side: DoubleSide }), 'crown');
  const inside = look.rootFilling !== null || look.post !== null;
  if (look.body === 'missing') {
    add(whole, enamel({ ...glass, opacity: 0.16 }), 'ghost');
  } else if (look.body === 'natural' && !inside) {
    add(whole, enamel(), 'tooth');
  } else {
    if (look.body !== 'root') crownOnly();
    if (look.body === 'implant') {
      add(
        implantGeometry(shape),
        new MeshStandardMaterial({
          color: lookOf('implant').color,
          roughness: 0.3,
          metalness: 0.75,
          side: DoubleSide,
        }),
        'implant'
      );
    } else if (look.body !== 'hanging') {
      const root = inside ? { ...glass, opacity: 0.45 } : { side: DoubleSide };
      add(half(shape, whole, 'root'), enamel(root), 'root');
      if (look.rootFilling) {
        for (const each of rootFillingGeometries(shape)) {
          add(each, new MeshStandardMaterial({ color: look.rootFilling }), 'filling');
        }
      }
      const post = look.post && postGeometry(shape);
      if (post) {
        const metal = { color: look.post!, roughness: 0.35, metalness: 0.6 };
        add(post, new MeshStandardMaterial(metal), 'post');
      }
    }
    whole.dispose();
  }

  let rings = 0;
  for (const { zone, color } of look.marks) {
    if (zone === 'ring') {
      const ring = add(
        new TorusGeometry(shape.width * 0.54 + 1.3 * rings++, 0.6, 14, 48),
        new MeshStandardMaterial({ color }),
        'ring'
      );
      ring.scale.y = Math.max(1, shape.depth / shape.width);
      ring.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), shape.occlusal);
      continue;
    }
    for (const { at, radius } of markPlaces(shape, zone)) {
      const ball = add(
        new SphereGeometry(radius, 24, 16),
        new MeshStandardMaterial({ ...glass, color, opacity: 0.6, roughness: 0.6 }),
        zone
      );
      ball.position.copy(at);
    }
  }

  const outline = new Mesh(
    outlineGeometry(shape.geometry),
    new MeshBasicMaterial({ side: BackSide })
  );
  outline.userData.outline = true;
  outline.visible = false;
  outline.renderOrder = 2;
  // Keeps the rim a rim where the tooth itself is see-through, such as a filled root.
  const mask = new Mesh(
    shape.geometry.clone(),
    new MeshBasicMaterial({
      colorWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    })
  );
  mask.userData.outline = true;
  mask.renderOrder = 1;
  outline.add(mask);
  group.add(outline);

  // Everything above is made of copies.
  if (shape !== typical) shape.geometry.dispose();

  if (!gone) {
    const { tip, turn, along, out, rise } = placing(entries, tooth, position);
    group.position
      .addScaledVector(shape.mesial, along)
      .addScaledVector(shape.buccal, out)
      .addScaledVector(shape.occlusal, rise);
    // Around the line from cheek to tongue, so that the crown leans along the arch.
    const axis = shape.occlusal.clone().cross(shape.mesial).normalize();
    group.quaternion
      .setFromAxisAngle(axis, (tip * Math.PI) / 180)
      .multiply(new Quaternion().setFromAxisAngle(turnAxis(shape), (turn * Math.PI) / 180));
  }

  const label = numberLabel(tooth);
  if (label) group.add(label);
  return group;
}

/** The tooth, slightly larger: seen from behind it, only its rim shows. */
function outlineGeometry(tooth: BufferGeometry): BufferGeometry {
  const geometry = tooth.clone();
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < position.count; i++) {
    position.setXYZ(
      i,
      position.getX(i) + normal.getX(i) * 0.35,
      position.getY(i) + normal.getY(i) * 0.35,
      position.getZ(i) + normal.getZ(i) * 0.35
    );
  }
  return geometry;
}

function numberLabel(tooth: string): Sprite | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.font = '500 50px system-ui, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#34526c';
  context.fillText(tooth, 48, 50);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const sprite = new Sprite(new SpriteMaterial({ map, depthTest: false }));
  sprite.scale.setScalar(3.6);
  sprite.renderOrder = 4;
  return sprite;
}

function disposeAll(root: Object3D) {
  root.traverse((object) => {
    if (object instanceof Sprite) {
      object.material.map?.dispose();
      object.material.dispose();
    } else if (object instanceof Mesh) {
      object.geometry.dispose();
      (object.material as Material).dispose();
    }
  });
}
