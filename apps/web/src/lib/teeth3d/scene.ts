import type { ChartEntry } from '@dental/contracts';
import {
  BackSide,
  BufferAttribute,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { COLORS, toothAppearance } from './appearance';
import {
  crownGeometry,
  gumGeometry,
  implantGeometry,
  rootFillingGeometries,
  rootGeometries,
} from './geometry';
import { isUpper, TEETH, toothObjectName, toothPlace, toothSize } from './layout';

/** The 3D drawing itself, without React. It draws only when something changes. */

export const VIEWS = ['front', 'right', 'left', 'upper', 'lower'] as const;
export type TeethView = (typeof VIEWS)[number];

const CAMERA: Record<TeethView, [number, number, number]> = {
  front: [0, 12, 175],
  // The patient's right is on the viewer's left.
  right: [-150, 12, 75],
  left: [150, 12, 75],
  upper: [0, -170, 12],
  lower: [0, 170, 12],
};

/** A press that moves further than this many pixels turns the model instead of choosing. */
const CLICK_SLOP = 6;

export interface TeethSceneOptions {
  onPick: (tooth: string) => void;
}

export class TeethScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 1, 1000);
  private readonly controls: OrbitControls;
  private readonly arches = { upper: new Group(), lower: new Group() };
  private readonly gumMaterial = new MeshStandardMaterial({
    color: COLORS.gum,
    roughness: 0.55,
    side: DoubleSide,
  });
  private readonly resizeObserver: ResizeObserver;
  private entries: ChartEntry[] = [];
  private selected: string | null = null;
  private hovered: string | null = null;
  private roots = true;
  private frame = 0;
  private pressed: { x: number; y: number } | null = null;

  /** Throws when the browser has no WebGL. */
  constructor(
    private readonly container: HTMLElement,
    private readonly options: TeethSceneOptions
  ) {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    // The model is described by the text around it.
    canvas.setAttribute('aria-hidden', 'true');
    container.append(canvas);

    const key = new DirectionalLight('#ffffff', 1.9);
    key.target.position.z = -140;
    key.position.set(60, 90, 0);
    const fill = new DirectionalLight('#ffffff', 0.7);
    fill.target.position.z = -60;
    fill.position.set(-90, -60, 0);
    this.scene.add(new HemisphereLight('#ffffff', '#cbd5e1', 1.5));
    // The lamps move with the viewer, so every side is as bright as the front.
    this.camera.add(key, key.target, fill, fill.target);
    this.scene.add(this.camera);
    for (const [name, arch] of Object.entries(this.arches)) {
      const gum = new Mesh(gumGeometry(name === 'upper'), this.gumMaterial);
      gum.name = 'Gum';
      gum.renderOrder = 2;
      arch.add(gum);
      this.scene.add(arch);
    }

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    // The wheel keeps scrolling the page; the buttons zoom.
    this.controls.enableZoom = false;
    this.controls.addEventListener('change', this.draw);
    // A finger can still scroll the page up and down over the model.
    canvas.style.touchAction = 'pan-y';

    canvas.addEventListener('pointerdown', this.pointerDown);
    canvas.addEventListener('pointerup', this.pointerUp);
    canvas.addEventListener('pointermove', this.pointerMove);
    canvas.addEventListener('pointerleave', this.pointerLeave);
    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(container);
    this.resize();
    this.setView('front');
    this.setRoots(true);
  }

  setEntries(entries: ChartEntry[]) {
    this.entries = entries;
    for (const tooth of TEETH) this.rebuild(tooth);
    this.highlight();
  }

  setSelected(tooth: string | null) {
    this.selected = tooth;
    this.highlight();
  }

  /** Off hides the roots behind a solid gum. */
  setRoots(shown: boolean) {
    this.roots = shown;
    this.gumMaterial.transparent = shown;
    this.gumMaterial.opacity = shown ? 0.2 : 1;
    this.gumMaterial.depthWrite = !shown;
    this.gumMaterial.needsUpdate = true;
    this.scene.traverse((object) => {
      if (object.userData.root) object.visible = shown;
    });
    this.draw();
  }

  setView(view: TeethView) {
    // Looking at the biting surfaces, the other arch would be in the way.
    this.arches.upper.visible = view !== 'lower';
    this.arches.lower.visible = view !== 'upper';
    this.camera.position.set(...CAMERA[view]);
    this.fit();
    this.controls.update();
    this.draw();
  }

  zoom(factor: number) {
    this.camera.zoom = Math.min(4, Math.max(0.7, this.camera.zoom * factor));
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    disposeAll(this.scene);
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

  /** Steps back on narrow screens so that the whole arch stays in the picture. */
  private fit() {
    this.camera.zoom = Math.min(0.92, this.camera.aspect / 1.1);
    this.camera.updateProjectionMatrix();
  }

  private rebuild(tooth: string) {
    const arch = isUpper(tooth) ? this.arches.upper : this.arches.lower;
    const old = arch.getObjectByName(toothObjectName(tooth));
    if (old) {
      disposeAll(old);
      arch.remove(old);
    }
    arch.add(buildTooth(this.entries, tooth, this.roots));
  }

  private highlight() {
    for (const tooth of TEETH) {
      const outline = this.scene
        .getObjectByName(toothObjectName(tooth))
        ?.children.find((child) => child.userData.outline) as
        Mesh<BufferGeometry, MeshBasicMaterial> | undefined;
      if (!outline) continue;
      outline.visible = tooth === this.selected || tooth === this.hovered;
      outline.material.color.set(tooth === this.selected ? '#0284c7' : '#7dd3fc');
    }
    this.draw();
  }

  /** Shows the numbers of the teeth that face the viewer, so those behind do not overlap them. */
  private placeLabels() {
    const eye = this.camera.position.clone().normalize();
    const fromAbove = Math.abs(eye.y) > 0.75;
    for (const tooth of TEETH) {
      const label = this.scene
        .getObjectByName(toothObjectName(tooth))
        ?.children.find((child) => child instanceof Sprite);
      if (!label) continue;
      const { turn } = toothPlace(tooth);
      const outwards = new Vector3(Math.sin(turn), 0, Math.cos(turn));
      label.visible = fromAbove || outwards.dot(eye) > 0.55;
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
      if (hit.object.name === 'Gum') {
        if (this.roots) continue;
        return null;
      }
      if (!hit.object.visible || hit.object.userData.outline) continue;
      const tooth: unknown = hit.object.parent?.userData.tooth;
      if (typeof tooth === 'string') return tooth;
    }
    return null;
  }

  private readonly pointerDown = (event: PointerEvent) => {
    this.pressed = { x: event.clientX, y: event.clientY };
  };

  private readonly pointerUp = (event: PointerEvent) => {
    const from = this.pressed;
    this.pressed = null;
    if (!from || Math.hypot(event.clientX - from.x, event.clientY - from.y) > CLICK_SLOP) return;
    const tooth = this.toothAt(event);
    if (tooth) this.options.onPick(tooth);
  };

  private readonly pointerMove = (event: PointerEvent) => {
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

/** One tooth as a named group: Tooth_16 holds its crown, roots and number. */
export function buildTooth(entries: ChartEntry[], tooth: string, rootsShown: boolean): Group {
  const look = toothAppearance(entries, tooth);
  const place = toothPlace(tooth);
  const size = toothSize(tooth);
  const group = new Group();
  group.name = toothObjectName(tooth);
  group.userData = { tooth, body: look.body };
  group.position.set(place.x, place.y, place.z);
  group.rotation.y = place.turn;

  const missing = look.body === 'missing';
  const ghost = { transparent: true, opacity: 0.35, depthWrite: false };
  const add = (geometry: BufferGeometry, material: MeshStandardMaterial, root = false) => {
    const mesh = new Mesh(geometry, material);
    mesh.userData.root = root;
    mesh.visible = !root || rootsShown;
    group.add(mesh);
    return mesh;
  };

  const { geometry, regions } = crownGeometry(tooth);
  const colors = new Float32Array(regions.length * 9);
  const color = new Color();
  regions.forEach((surface, triangle) => {
    color.set(missing ? COLORS.missing : (look.surfaces[surface] ?? look.crownColor));
    for (let corner = 0; corner < 3; corner++) color.toArray(colors, triangle * 9 + corner * 3);
  });
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  add(
    geometry,
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, ...(missing && ghost) })
  );

  const outline = new Mesh(outlineGeometry(geometry), new MeshBasicMaterial({ side: BackSide }));
  outline.userData.outline = true;
  outline.visible = false;
  group.add(outline);

  if (look.body === 'implant') {
    add(
      implantGeometry(tooth),
      new MeshStandardMaterial({
        color: COLORS.implant,
        roughness: 0.35,
        metalness: 0.45,
        side: DoubleSide,
      }),
      true
    );
  } else if (!missing) {
    for (const each of rootGeometries(tooth)) {
      add(
        each,
        new MeshStandardMaterial({
          color: COLORS.root,
          roughness: 0.6,
          ...(look.rootFilled && { transparent: true, opacity: 0.35, depthWrite: false }),
        }),
        true
      );
    }
    if (look.rootFilled) {
      for (const each of rootFillingGeometries(tooth)) {
        add(each, new MeshStandardMaterial({ color: COLORS.rootFilling }), true);
      }
    }
  }

  if (look.mobile) {
    const collar = add(
      new TorusGeometry(size.width * 0.52, 0.7, 12, 40),
      new MeshStandardMaterial({ color: COLORS.mobility })
    );
    collar.rotation.x = Math.PI / 2;
    collar.scale.y = Math.max(1, size.depth / size.width);
    collar.position.y = place.occlusal * 1.2;
  }

  if (look.body === 'impacted') {
    // A sign for "impacted", not its measured position: sunk into the gum and tipped mesially.
    group.position.y -= place.occlusal * 8;
    group.rotation.order = 'YXZ';
    group.rotation.z = -place.mesial * place.occlusal * 0.5;
  }

  const label = numberLabel(tooth);
  if (label) {
    // Outside the arch and beyond the root tip, so that it never covers a finding.
    label.position.set(0, -place.occlusal * (size.root + 5), size.depth / 2 + 5);
    group.add(label);
  }
  return group;
}

/** The crown, slightly larger: seen from behind it, only its rim shows. */
function outlineGeometry(crown: BufferGeometry): BufferGeometry {
  const geometry = crown.clone();
  geometry.deleteAttribute('color');
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < position.count; i++) {
    position.setXYZ(
      i,
      position.getX(i) + normal.getX(i) * 0.55,
      position.getY(i) + normal.getY(i) * 0.55,
      position.getZ(i) + normal.getZ(i) * 0.55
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
  context.font = '600 52px system-ui, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#404040';
  context.fillText(tooth, 48, 50);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const sprite = new Sprite(new SpriteMaterial({ map, depthTest: false }));
  sprite.scale.setScalar(7);
  sprite.renderOrder = 3;
  return sprite;
}

function disposeAll(root: { traverse: Scene['traverse'] }) {
  root.traverse((object) => {
    if (object instanceof Sprite) {
      object.material.map?.dispose();
      object.material.dispose();
    } else if (object instanceof Mesh) {
      object.geometry.dispose();
      (object.material as MeshStandardMaterial).dispose();
    }
  });
}
