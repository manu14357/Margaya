import type * as THREE from "three";
import { cadFormatOf } from "../cad-formats";
import { prefersReducedMotion } from "../hooks";
import type { PreviewSource } from "../types";
import { type CadModel, type CadNode, readCadModel } from "./model-cad";
import { isMeshFormat, type MeshPart, parseMeshOffThread } from "./model-mesh";
import {
  type ModelPart,
  modelPartsOf,
  type PartNode,
  partIdsOf,
} from "./model-parts";
import type { BodyLook, ModelCamera } from "./model-pose";
import {
  fitDistance,
  HOME_DIRECTION,
  THUMBNAIL_SIZE,
  type Vec3,
  VIEW_FOV,
} from "./model-view";

// One 3D model in one element: reading the file, the three.js scene and the
// camera. Used by the file preview's 3D renderer and by the inline model
// viewer, which add their own controls around it. three.js itself loads here,
// on first use. It draws only when something changes.

/** What was measured, in millimetres; null when the file can't tell. */
export type ModelMeasures = {
  size: Vec3 | null;
  area: number | null;
  volume: number | null;
};

/** One body, measured where the file puts it: mm along the file's axes. */
export type BodyFacts = { centre: Vec3; size: Vec3; triangles: number };

/** A cut through the whole model, across one of the file's own axes. */
export type ModelSection = {
  axis: 0 | 1 | 2;
  /** From 0 (the model's near side) to 1. */
  at: number;
  /** Keeps the other half. */
  flip: boolean;
};

/** Where someone pointed at the model. */
export type ModelPick = { point: Vec3; body: number };

export type OpenModel = {
  parts: ModelPart[];
  measures: ModelMeasures;
  /** Per body: its part id, then those of everything that holds it. */
  chains: string[][];
  bodies: BodyFacts[];
  /** The model's box, in mm along the file's own axes. */
  box: { min: Vec3; max: Vec3 };
  setWireframe: (on: boolean) => void;
  resetView: () => void;
  /** Turns the model by these angles, in radians. */
  turn: (round: number, over: number) => void;
  /** Above 1 moves closer. */
  zoom: (factor: number) => void;
  /** Off: the pointer and touch scroll the page instead. */
  setInteractive: (on: boolean) => void;
  /** How each body is drawn, in the order of `bodies`. */
  setLooks: (looks: readonly BodyLook[]) => void;
  /** Moves each body by so much from its place; null puts all back. */
  setOffsets: (offsets: readonly Vec3[] | null, animate?: boolean) => void;
  setSection: (section: ModelSection | null) => void;
  /** Called with what a click hits, or null beside the model. */
  onPick: (listener: ((pick: ModelPick | null) => void) | null) => void;
  /** What the middle of the view shows: the keyboard's click. */
  pickCentre: () => ModelPick | null;
  /** Dots on these points, joined by a line. */
  setMarks: (points: readonly Vec3[]) => void;
  getCamera: () => ModelCamera;
  setCamera: (camera: ModelCamera, animate?: boolean) => void;
  /** The current view as a PNG. */
  capture: () => Promise<Blob | null>;
  /** A square PNG from the current side, the whole model in frame. */
  captureThumbnail: () => Promise<Blob | null>;
  dispose: () => void;
};

/** The model held nothing the viewer can draw. */
class EmptyModelError extends Error {}

/** This browser or device can't draw 3D at all. */
export class NoWebGlError extends Error {}

function canDraw3d(): boolean {
  try {
    const probe = document.createElement("canvas");
    const context = probe.getContext("webgl2");
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    return context !== null;
  } catch {
    return false;
  }
}

const NEUTRAL = 0xb8c2bd;
/** Edge lines of a CAD file read in the page: above this they cost too much. */
const MAX_EDGE_TRIANGLES = 300_000;
/** The cut faces of solids: plainly not a surface of the part. */
const CUT_COLOR = 0xc96f5a;
/** A click may shake this many pixels; a point snaps to a corner nearby. */
const CLICK_SLOP = 5;
const SNAP_PIXELS = 12;
const MOVE_MS = 450;

type Loaded = {
  object: THREE.Object3D;
  /** One object per body, in the order the parts list numbers them. */
  bodies: THREE.Object3D[];
  tree: PartNode;
  /** Millimetres per unit, or null when the file doesn't say. */
  unit: number | null;
  /** The scene still has to be turned: the file has Z up. */
  zUp: boolean;
  /** The file's own axes have Z up, turned already or not. */
  measureZUp: boolean;
  /** Solids have a volume; a mesh file may be a loose surface. */
  solid: boolean;
  /** Its matrix turns millimetres of the file into the scene's units. */
  frame: THREE.Object3D;
};

function materialOf(three: typeof THREE, color?: THREE.ColorRepresentation) {
  return new three.MeshStandardMaterial({
    color: color ?? NEUTRAL,
    metalness: 0.1,
    roughness: 0.65,
    // Open surfaces and files with mixed-up windings have a back too.
    side: three.DoubleSide,
  });
}

/** One worker-parsed part as a three.js geometry. */
function geometryOf(three: typeof THREE, part: MeshPart) {
  const geometry = new three.BufferGeometry();
  geometry.setAttribute(
    "position",
    new three.BufferAttribute(part.position, 3),
  );
  if (part.normal) {
    geometry.setAttribute("normal", new three.BufferAttribute(part.normal, 3));
  }
  if (part.color && part.colorSize) {
    geometry.setAttribute(
      "color",
      new three.BufferAttribute(
        part.color,
        part.colorSize,
        part.colorNormalized,
      ),
    );
  }
  if (part.index) geometry.setIndex(new three.BufferAttribute(part.index, 1));
  if (!part.normal) geometry.computeVertexNormals();
  return geometry;
}

function vertexColored(three: typeof THREE) {
  const material = materialOf(three, 0xffffff);
  material.vertexColors = true;
  return material;
}

/** Parts parsed in the mesh worker. */
function loadedMesh(three: typeof THREE, parts: readonly MeshPart[]): Loaded {
  const object = new three.Group();
  const neutral = materialOf(three);
  const bodies = parts.map((part) => {
    const mesh = new three.Mesh(
      geometryOf(three, part),
      part.color ? vertexColored(three) : neutral,
    );
    object.add(mesh);
    return mesh;
  });
  return {
    object,
    bodies,
    tree: {
      name: "",
      bodies: parts.map((part, body) => ({ name: part.name ?? "", body })),
      children: [],
    },
    unit: 1,
    zUp: true,
    measureZUp: true,
    solid: false,
    frame: object,
  };
}

/** A CAD model's bodies, one mesh each, coloured as the file says. */
function loadedCad(three: typeof THREE, model: CadModel): Loaded {
  const object = new three.Group();
  const neutral = materialOf(three);
  const byColor = new Map<string, THREE.Material>();
  const withEdges = model.triangles <= MAX_EDGE_TRIANGLES;
  const line = new three.LineBasicMaterial({ color: 0x26302c });
  const bodies = model.meshes.map((cadMesh) => {
    let material: THREE.Material = neutral;
    if (cadMesh.geometry.color) material = vertexColored(three);
    else if (cadMesh.color) {
      const key = cadMesh.color.join(",");
      // The kernel's colours are linear already, as three.js wants them.
      material =
        byColor.get(key) ??
        materialOf(three, new three.Color().setRGB(...cadMesh.color));
      byColor.set(key, material);
    }
    const geometry = geometryOf(three, cadMesh.geometry);
    const mesh = new three.Mesh(geometry, material);
    mesh.name = cadMesh.name;
    if (withEdges && cadMesh.triangles > 0) {
      mesh.add(
        new three.LineSegments(new three.EdgesGeometry(geometry, 30), line),
      );
    }
    object.add(mesh);
    return mesh;
  });
  const node = (from: CadNode): PartNode => ({
    name: from.name,
    bodies: from.meshes.map((body) => ({
      name: model.meshes[body]?.name ?? "",
      body,
    })),
    children: from.children.map(node),
  });
  return {
    object,
    bodies,
    tree: node(model.root),
    unit: 1,
    zUp: true,
    measureZUp: true,
    solid: true,
    frame: object,
  };
}

/** The name the file gave: three.js changes and numbers its own. */
function nameOf(object: THREE.Object3D): string {
  const given = object.userData.name;
  return typeof given === "string" ? given : object.name;
}

/** The part id a node of the server's own web models carries. */
function partIdOf(object: THREE.Object3D): string | undefined {
  const id = object.userData.partId;
  return typeof id === "string" && id !== "" ? id : undefined;
}

/** A glTF scene: one of the server's own web models, or anyone's. */
function loadedGltf(three: typeof THREE, scene: THREE.Object3D): Loaded {
  const bodies: THREE.Object3D[] = [];
  // A part of several colours is one node with a mesh for each.
  const isPart = (object: THREE.Object3D) =>
    partIdOf(object) !== undefined &&
    !object.children.some((child) => partIdOf(child) !== undefined);
  const isBody = (object: THREE.Object3D) =>
    object.userData.body !== undefined ||
    isPart(object) ||
    (object as THREE.Mesh).isMesh === true;
  const node = (object: THREE.Object3D): PartNode => {
    const own: Array<{ name: string; body: number; partId?: string }> = [];
    const children: PartNode[] = [];
    for (const child of object.children) {
      if (isBody(child)) {
        own.push({
          name: nameOf(child),
          body: bodies.length,
          partId: partIdOf(child),
        });
        bodies.push(child);
        // A mesh may carry further meshes of its own in anyone's file.
        if (
          child.userData.body === undefined &&
          !isPart(child) &&
          child.children.length > 0
        ) {
          children.push(node(child));
        }
      } else if ("converted" in child.userData) {
        // Our own root only turns and scales.
        children.push(...child.children.map(node));
      } else {
        children.push(node(child));
      }
    }
    return {
      name: object === scene ? "" : nameOf(object),
      partId: partIdOf(object),
      bodies: own,
      children,
    };
  };
  const tree = node(scene);
  const ours = scene.children.find((child) => "converted" in child.userData);
  // Our own root holds millimetres; anyone else's file is in metres.
  let frame = ours;
  if (!frame) {
    frame = new three.Object3D();
    frame.scale.setScalar(1 / 1000);
    scene.add(frame);
  }
  return {
    object: scene,
    bodies,
    tree,
    unit: 1000,
    zUp: false,
    measureZUp: ours !== undefined && ours.rotation.x !== 0,
    solid: ours?.userData.cad === true,
    frame,
  };
}

/**
 * Where DRACOLoader fetches its decoder: the files bundled with three,
 * served as this build's own assets (the CSP allows WebAssembly and blob:
 * workers, which the decoder needs).
 */
const DRACO_PATH = "margaya-draco/";

async function dracoUrlModifier() {
  const [wrapper, wasm] = await Promise.all([
    import("three/examples/jsm/libs/draco/draco_wasm_wrapper.js?url"),
    import("three/examples/jsm/libs/draco/draco_decoder.wasm?url"),
  ]);
  return (url: string) => {
    if (url === `${DRACO_PATH}draco_wasm_wrapper.js`) return wrapper.default;
    if (url === `${DRACO_PATH}draco_decoder.wasm`) return wasm.default;
    return url;
  };
}

/** Turns data: URIs in a .gltf into blob: URLs it can fetch, revoked later. */
function dataUriModifier(urls: string[]) {
  return (url: string) => {
    if (!url.startsWith("data:")) return url;
    const comma = url.indexOf(",");
    const meta = url.slice(5, comma);
    const payload = url.slice(comma + 1);
    const bytes = meta.endsWith(";base64")
      ? Uint8Array.from(atob(payload), (char) => char.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(payload));
    const blobUrl = URL.createObjectURL(
      new Blob([bytes], {
        type: meta.replace(/;base64$/, "") || "application/octet-stream",
      }),
    );
    urls.push(blobUrl);
    return blobUrl;
  };
}

async function readGltf(three: typeof THREE, data: ArrayBuffer) {
  const blobUrls: string[] = [];
  const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }, modifier] =
    await Promise.all([
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/loaders/DRACOLoader.js"),
      import("three/examples/jsm/libs/meshopt_decoder.module.js"),
      dracoUrlModifier(),
    ]);
  const manager = new three.LoadingManager();
  manager.setURLModifier(dataUriModifier(blobUrls));
  const dracoManager = new three.LoadingManager();
  dracoManager.setURLModifier(modifier);
  const draco = new DRACOLoader(dracoManager).setDecoderPath(DRACO_PATH);
  try {
    const gltf = await new GLTFLoader(manager)
      .setDRACOLoader(draco)
      .setMeshoptDecoder(MeshoptDecoder)
      .parseAsync(data, "");
    return loadedGltf(three, gltf.scene);
  } finally {
    draco.dispose();
    for (const url of blobUrls) URL.revokeObjectURL(url);
  }
}

async function readModel(
  three: typeof THREE,
  input: ModelInput,
  signal: AbortSignal,
): Promise<Loaded> {
  const { extension, source } = input;
  const data = input.bytes.slice().buffer;
  const cadFormat = cadFormatOf(extension);
  if (cadFormat) {
    const model = await readCadModel(cadFormat, data, source, signal);
    if (model.triangles === 0) throw new EmptyModelError();
    return loadedCad(three, model);
  }
  if (isMeshFormat(extension)) {
    const parts = await parseMeshOffThread(extension, data, signal);
    const loaded = loadedMesh(three, parts);
    // OBJ comes from graphics programs, where Y is up.
    return extension === "obj"
      ? { ...loaded, zUp: false, measureZUp: false }
      : loaded;
  }
  if (extension === "3mf") {
    // 3MF is XML in a zip; its loader needs DOMParser, so it stays on the
    // page. The loader drops the file's unit, so there is no size to show.
    const { ThreeMFLoader } = await import(
      "three/examples/jsm/loaders/3MFLoader.js"
    );
    const loaded = loadedGltf(three, new ThreeMFLoader().parse(data));
    loaded.frame.scale.setScalar(1);
    return { ...loaded, unit: null, zUp: true, measureZUp: true };
  }
  if (extension === "glb" || extension === "gltf") return readGltf(three, data);
  throw new Error(`Unsupported model format: ${extension}`);
}

/** Every geometry, material and texture under `root`, disposed. */
function disposeTree(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value && typeof value === "object" && "isTexture" in value) {
          (value as THREE.Texture).dispose();
        }
      }
      material.dispose();
    }
  });
}

/** Surface and enclosed volume of everything under `root`, in its units. */
function measureSurface(three: typeof THREE, root: THREE.Object3D) {
  let area = 0;
  let volume = 0;
  const a = new three.Vector3();
  const b = new three.Vector3();
  const c = new three.Vector3();
  const normal = new three.Vector3();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const position = mesh.geometry.getAttribute("position");
    const index = mesh.geometry.getIndex();
    if (!position) return;
    const corners = index ? index.count : position.count;
    const at = (corner: number, into: THREE.Vector3) =>
      into
        .fromBufferAttribute(position, index ? index.getX(corner) : corner)
        .applyMatrix4(mesh.matrixWorld);
    let enclosed = 0;
    for (let corner = 0; corner + 2 < corners; corner += 3) {
      at(corner, a);
      at(corner + 1, b);
      at(corner + 2, c);
      normal.crossVectors(b.sub(a), c.sub(a));
      area += normal.length() / 2;
      enclosed += a.dot(normal) / 6;
    }
    volume += Math.abs(enclosed);
  });
  return { area, volume };
}

export type ModelInput = {
  bytes: Uint8Array;
  /** What the bytes are: the file's extension, or "glb" for a web model. */
  extension: string;
  source: PreviewSource;
};

/** Reads the file and shows it inside `mount`. */
export async function openModel(
  mount: HTMLElement,
  input: ModelInput,
  signal: AbortSignal,
): Promise<OpenModel> {
  const aborted = () => {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  };
  // Asked first: without it, three.js and the file are read for nothing.
  if (!canDraw3d()) throw new NoWebGlError();
  const [three, { OrbitControls }] = await Promise.all([
    import("three"),
    import("three/examples/jsm/controls/OrbitControls.js"),
  ]);
  aborted();
  const loaded = await readModel(three, input, signal);
  const { object, bodies, unit, zUp } = loaded;
  if (signal.aborted) {
    disposeTree(object);
    aborted();
  }

  const scene = new three.Scene();
  const stand = new three.Group();
  // CAD, STL, PLY and 3MF files are drawn with Z up.
  if (zUp) stand.rotation.x = -Math.PI / 2;
  stand.add(object);
  stand.updateMatrixWorld(true);
  const bounds = new three.Box3().setFromObject(stand);
  if (bounds.isEmpty()) {
    disposeTree(object);
    throw new EmptyModelError();
  }
  const size = bounds.getSize(new three.Vector3());
  const surface = measureSurface(three, stand);
  const box: Vec3 = [size.x, size.y, size.z];
  const scale = unit ?? 0;
  const measures: ModelMeasures = {
    size: unit
      ? ((loaded.measureZUp ? [size.x, size.z, size.y] : box).map(
          (value) => value * scale,
        ) as Vec3)
      : null,
    area: unit ? surface.area * scale ** 2 : null,
    volume: unit && loaded.solid ? surface.volume * scale ** 3 : null,
  };
  // Faces step back a little, so edge lines on them stay whole.
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    mesh.material.polygonOffset = true;
    mesh.material.polygonOffsetFactor = 1;
    mesh.material.polygonOffsetUnits = 1;
  });
  // Centred on the origin, which the camera turns around.
  stand.position.sub(bounds.getCenter(new three.Vector3()));
  scene.add(stand);
  stand.updateMatrixWorld(true);

  // Between the scene and the file's own millimetres.
  const toScene = loaded.frame.matrixWorld.clone();
  const toFile = toScene.clone().invert();
  const inFile = (point: THREE.Vector3): Vec3 => {
    const { x, y, z } = point.clone().applyMatrix4(toFile);
    return [x, y, z];
  };
  const inScene = (point: Vec3) =>
    new three.Vector3(...point).applyMatrix4(toScene);
  const boxOf = (target: THREE.Object3D) => {
    const found = new three.Box3().setFromObject(target).applyMatrix4(toFile);
    return { min: found.min, max: found.max };
  };
  const whole = boxOf(object);
  const facts = bodies.map((body): BodyFacts => {
    const { min, max } = boxOf(body);
    if (min.x > max.x) {
      return { centre: [0, 0, 0], size: [0, 0, 0], triangles: 0 };
    }
    let triangles = 0;
    body.traverse((child) => {
      const { geometry, isMesh } = child as THREE.Mesh;
      if (!isMesh) return;
      const corners = geometry.getIndex() ?? geometry.getAttribute("position");
      triangles += Math.floor((corners?.count ?? 0) / 3);
    });
    return {
      centre: [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2],
      size: [max.x - min.x, max.y - min.y, max.z - min.z],
      triangles,
    };
  });

  scene.add(new three.HemisphereLight(0xffffff, 0x8899aa, 1.6));
  const key = new three.DirectionalLight(0xffffff, 2.2);
  key.position.set(3, 5, 4);
  scene.add(key);
  const fill = new three.DirectionalLight(0xffffff, 0.8);
  fill.position.set(-4, -2, -3);
  scene.add(fill);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new three.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    disposeTree(scene);
    throw new NoWebGlError();
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = three.SRGBColorSpace;
  const width = mount.clientWidth || 800;
  const height = mount.clientHeight || 600;
  renderer.setSize(width, height);
  const canvas = renderer.domElement;
  canvas.className = "mfp-model-canvas";
  mount.append(canvas);

  const camera = new three.PerspectiveCamera(VIEW_FOV, width / height);
  const controls = new OrbitControls(camera, canvas);
  const draw = () => renderer.render(scene, camera);
  // Until someone moves it, the view follows the size of its box.
  let moved = false;
  /** The room the model takes, moved parts included. */
  let room: Vec3 = box;
  const frame = () => {
    const distance = fitDistance(room, HOME_DIRECTION, camera.aspect);
    camera.position.set(...HOME_DIRECTION).multiplyScalar(distance);
    const radius = Math.hypot(...room) / 2;
    camera.near = Math.max(distance / 1000, (distance - radius) / 50);
    camera.far = distance * 20 + radius;
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, 0);
    controls.minDistance = distance / 200;
    controls.maxDistance = distance * 10;
    controls.update();
    moved = false;
  };
  const onStart = () => {
    moved = true;
  };
  controls.addEventListener("start", onStart);
  controls.addEventListener("change", draw);
  frame();
  draw();

  const resize = () => {
    const w = mount.clientWidth;
    const h = mount.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!moved) frame();
    draw();
  };
  const observer =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
  observer?.observe(mount);

  // --- how parts are drawn -------------------------------------------------

  type Drawn = {
    object: THREE.Mesh | THREE.LineSegments;
    line: boolean;
    own: THREE.Material | THREE.Material[];
  };
  const numbers = new Map(bodies.map((body, at) => [body, at]));
  const drawn: Drawn[][] = bodies.map((body) => {
    const found: Drawn[] = [];
    const add = (child: THREE.Object3D) => {
      const mesh = child as THREE.Mesh;
      const line = (child as THREE.Line).isLine === true;
      if (mesh.isMesh || line) {
        found.push({ object: mesh, line, own: mesh.material });
      }
      // A body inside this one is drawn as its own part says.
      for (const inner of child.children) {
        if (!numbers.has(inner)) add(inner);
      }
    };
    add(body);
    return found;
  });
  const surfaces = drawn.flat().filter(({ line }) => !line);
  const bodyOf = new Map<THREE.Object3D, number>();
  drawn.forEach((list, body) => {
    for (const { object: mesh } of list) bodyOf.set(mesh, body);
  });

  const ghostFace = new three.MeshStandardMaterial({
    color: NEUTRAL,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    side: three.DoubleSide,
  });
  const ghostLine = new three.LineBasicMaterial({
    color: 0x7d8a84,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });
  const colored = new Map<string, THREE.Material>();
  const coloredFace = (color: string) => {
    const known = colored.get(color);
    if (known) return known;
    const material = materialOf(three, color);
    material.polygonOffset = true;
    material.polygonOffsetFactor = 1;
    material.polygonOffsetUnits = 1;
    colored.set(color, material);
    return material;
  };
  let wireframe = false;
  /** Every face material in use, for settings that apply to them all. */
  const styleFaces = () => {
    const front = caps?.some((cap) => cap.visible) ?? false;
    const all = new Set<THREE.Material>(colored.values());
    for (const { own } of surfaces) {
      for (const material of Array.isArray(own) ? own : [own]) {
        all.add(material);
      }
    }
    for (const material of all) {
      (material as THREE.MeshStandardMaterial).wireframe = wireframe;
      // Behind the cut, the caps show instead of the faces' own backs.
      material.side = front ? three.FrontSide : three.DoubleSide;
      material.needsUpdate = true;
    }
  };

  // --- the cut ---------------------------------------------------------------

  // The inside of a solid drawn in one flat colour reads as a cut face, and
  // costs no extra pass per part. Loose surfaces have no inside.
  let caps: THREE.Mesh[] | null = null;
  const capsOf = () => {
    if (caps) return caps;
    const material = new three.MeshBasicMaterial({
      color: CUT_COLOR,
      side: three.BackSide,
    });
    caps = surfaces.map(({ object: mesh }) => {
      const cap = new three.Mesh(mesh.geometry, material);
      cap.raycast = () => {};
      mesh.add(cap);
      return cap;
    });
    return caps;
  };
  let plane: THREE.Plane | null = null;
  const setSection = (section: ModelSection | null) => {
    if (!section) {
      plane = null;
      for (const cap of caps ?? []) cap.visible = false;
    } else {
      const { min, max } = whole;
      const at = min.clone().lerp(max, Math.min(1, Math.max(0, section.at)));
      const normal = new three.Vector3().setComponent(
        section.axis,
        section.flip ? 1 : -1,
      );
      plane = new three.Plane()
        .setFromNormalAndCoplanarPoint(normal, at)
        .applyMatrix4(toScene);
      if (loaded.solid) for (const cap of capsOf()) cap.visible = true;
    }
    renderer.clippingPlanes = plane ? [plane] : [];
    styleFaces();
    draw();
  };

  // --- moving parts and the camera -------------------------------------------

  const places = bodies.map((body) => body.position.clone());
  const current = bodies.map(() => new three.Vector3());
  const linear = new three.Matrix3().setFromMatrix4(toScene);
  // A move in the file's millimetres, in the space of the body's parent.
  const intoParent = bodies.map((body) =>
    body.parent
      ? new three.Matrix3()
          .setFromMatrix4(body.parent.matrixWorld)
          .invert()
          .multiply(linear)
      : linear,
  );
  // A body inside another one already moves with it.
  const holders = bodies.map((body) => {
    for (let outer = body.parent; outer; outer = outer.parent) {
      const at = numbers.get(outer);
      if (at !== undefined) return current[at];
    }
    return undefined;
  });
  const place = () => {
    bodies.forEach((body, at) => {
      body.position.copy(current[at] as THREE.Vector3);
      const holder = holders[at];
      if (holder) body.position.sub(holder);
      body.position
        .applyMatrix3(intoParent[at] as THREE.Matrix3)
        .add(places[at] as THREE.Vector3);
    });
  };
  let running = 0;
  const animations = new Map<string, (share: number) => void>();
  /** Runs `step` from 0 to 1; a later one of the same name replaces it. */
  const animate = (
    name: string,
    slowly: boolean,
    step: (share: number) => void,
  ) => {
    animations.delete(name);
    if (!slowly || prefersReducedMotion()) {
      step(1);
      draw();
      return;
    }
    const started = performance.now();
    const own = (share: number) => step(share);
    animations.set(name, own);
    const tick = () => {
      if (animations.get(name) !== own) return;
      const share = Math.min(1, (performance.now() - started) / MOVE_MS);
      // Slow at both ends.
      own(share * share * (3 - 2 * share));
      if (share < 1) running = requestAnimationFrame(tick);
      else animations.delete(name);
      draw();
    };
    running = requestAnimationFrame(tick);
  };

  const setOffsets: OpenModel["setOffsets"] = (offsets, slowly = false) => {
    const from = current.map((move) => move.clone());
    const to = bodies.map(
      (_, at) => new three.Vector3(...(offsets?.[at] ?? ([0, 0, 0] as Vec3))),
    );
    // The view grows with the model, until someone chose their own.
    const taken = new three.Box3();
    facts.forEach((fact, at) => {
      if (fact.triangles === 0) return;
      const centre = new three.Vector3(...fact.centre).add(
        to[at] as THREE.Vector3,
      );
      const half = new three.Vector3(...fact.size).multiplyScalar(0.5);
      taken.expandByPoint(centre.clone().add(half));
      taken.expandByPoint(centre.sub(half));
    });
    if (!taken.isEmpty()) {
      const { min, max } = taken.applyMatrix4(toScene);
      // Seen from the model's own middle, which the camera turns around.
      room = [
        2 * Math.max(Math.abs(min.x), Math.abs(max.x)),
        2 * Math.max(Math.abs(min.y), Math.abs(max.y)),
        2 * Math.max(Math.abs(min.z), Math.abs(max.z)),
      ];
    }
    animate("offsets", slowly, (share) => {
      current.forEach((move, at) => {
        move.lerpVectors(
          from[at] as THREE.Vector3,
          to[at] as THREE.Vector3,
          share,
        );
      });
      place();
      if (!moved) frame();
    });
  };

  const setCamera: OpenModel["setCamera"] = (view, slowly = false) => {
    moved = true;
    const fromPosition = camera.position.clone();
    const fromTarget = controls.target.clone();
    const toPosition = inScene(view.position);
    const toTarget = inScene(view.target);
    animate("camera", slowly, (share) => {
      camera.position.lerpVectors(fromPosition, toPosition, share);
      controls.target.lerpVectors(fromTarget, toTarget, share);
      controls.update();
    });
  };

  // --- pointing at the model -------------------------------------------------

  const ray = new three.Raycaster();
  const spot = new three.Vector2();
  const corner = new three.Vector3();
  /** What the view shows at this place of the canvas, in pixels. */
  const pickAt = (x: number, y: number): ModelPick | null => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    spot.set((x / w) * 2 - 1, 1 - (y / h) * 2);
    scene.updateMatrixWorld();
    ray.setFromCamera(spot, camera);
    const hit = ray
      .intersectObjects(
        surfaces.flatMap(({ object: mesh }) => {
          const body = bodies[bodyOf.get(mesh) ?? -1];
          return body?.visible && mesh.material !== ghostFace ? [mesh] : [];
        }),
        false,
      )
      .find(({ point }) => !plane || plane.distanceToPoint(point) >= 0);
    if (!hit) return null;
    let { point } = hit;
    const mesh = hit.object as THREE.Mesh;
    const position = mesh.geometry.getAttribute("position");
    // A corner of the hit face close to the pointer is what was meant.
    let nearest = SNAP_PIXELS;
    for (const index of hit.face ? [hit.face.a, hit.face.b, hit.face.c] : []) {
      corner
        .fromBufferAttribute(position as THREE.BufferAttribute, index)
        .applyMatrix4(mesh.matrixWorld);
      if (plane && plane.distanceToPoint(corner) < 0) continue;
      const at = corner.clone().project(camera);
      const away = Math.hypot(
        ((at.x + 1) / 2) * w - x,
        ((1 - at.y) / 2) * h - y,
      );
      if (away < nearest) {
        nearest = away;
        point = corner.clone();
      }
    }
    return { point: inFile(point), body: bodyOf.get(mesh) ?? -1 };
  };
  let listener: ((pick: ModelPick | null) => void) | null = null;
  let press: { x: number; y: number; id: number } | null = null;
  const onPointerDown = (event: PointerEvent) => {
    // A second finger is a pinch, not a click.
    press =
      event.isPrimary && event.button === 0
        ? { x: event.clientX, y: event.clientY, id: event.pointerId }
        : null;
  };
  const onPointerUp = (event: PointerEvent) => {
    const start = press;
    press = null;
    if (!listener || !start || start.id !== event.pointerId) return;
    const shake = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (shake > CLICK_SLOP) return;
    const bounds = canvas.getBoundingClientRect();
    listener(pickAt(event.clientX - bounds.left, event.clientY - bounds.top));
  };
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerup", onPointerUp);

  // The marks lie over the model, so none hides behind a face it touches.
  const marks = new three.Group();
  marks.renderOrder = 10;
  scene.add(marks);
  const markLine = new three.LineBasicMaterial({
    color: 0xd1431f,
    depthTest: false,
    transparent: true,
  });
  const markDot = new three.PointsMaterial({
    color: 0xd1431f,
    size: 9 * renderer.getPixelRatio(),
    sizeAttenuation: false,
    depthTest: false,
    transparent: true,
    alphaMap: dotTexture(three),
    alphaTest: 0.4,
  });
  const setMarks = (points: readonly Vec3[]) => {
    for (const mark of [...marks.children]) {
      (mark as THREE.Points).geometry.dispose();
      marks.remove(mark);
    }
    if (points.length > 0) {
      const geometry = new three.BufferGeometry().setFromPoints(
        points.map(inScene),
      );
      marks.add(new three.Points(geometry, markDot));
      if (points.length > 1) {
        marks.add(new three.Line(geometry.clone(), markLine));
      }
      for (const mark of marks.children) mark.renderOrder = 10;
    }
    draw();
  };

  const offset = new three.Vector3();
  const around = new three.Spherical();

  return {
    parts: modelPartsOf(loaded.tree),
    measures,
    chains: partIdsOf(loaded.tree).chains,
    bodies: facts,
    box: {
      min: [whole.min.x, whole.min.y, whole.min.z],
      max: [whole.max.x, whole.max.y, whole.max.z],
    },
    setWireframe: (on) => {
      wireframe = on;
      styleFaces();
      draw();
    },
    resetView: () => {
      animations.delete("camera");
      frame();
      draw();
    },
    turn: (round, over) => {
      moved = true;
      around.setFromVector3(offset.copy(camera.position).sub(controls.target));
      around.theta += round;
      around.phi += over;
      around.makeSafe();
      camera.position.setFromSpherical(around).add(controls.target);
      controls.update();
      draw();
    },
    zoom: (factor) => {
      moved = true;
      offset.copy(camera.position).sub(controls.target).divideScalar(factor);
      camera.position.copy(controls.target).add(offset);
      controls.update();
      draw();
    },
    setInteractive: (on) => {
      controls.enabled = on;
      canvas.style.touchAction = on ? "none" : "auto";
    },
    setLooks: (looks) => {
      const before = colored.size;
      looks.forEach(({ hidden, ghosted, color }, at) => {
        const body = bodies[at];
        if (!body) return;
        body.visible = !hidden;
        for (const { object: part, line, own } of drawn[at] ?? []) {
          if (ghosted) part.material = line ? ghostLine : ghostFace;
          else part.material = color && !line ? coloredFace(color) : own;
        }
      });
      if (colored.size !== before) styleFaces();
      draw();
    },
    setOffsets,
    setSection,
    onPick: (next) => {
      listener = next;
    },
    pickCentre: () => pickAt(canvas.clientWidth / 2, canvas.clientHeight / 2),
    setMarks,
    getCamera: () => ({
      position: inFile(camera.position),
      target: inFile(controls.target),
    }),
    setCamera,
    capture: () =>
      new Promise<Blob | null>((resolve) => {
        // Draw first: the canvas keeps no frame between renders.
        draw();
        canvas.toBlob(resolve, "image/png");
      }),
    captureThumbnail: async () => {
      // A renderer of its own: the picture doesn't depend on the view's
      // size or pixel ratio, only on the side the model is seen from.
      const picture = document.createElement("canvas");
      const offscreen = new three.WebGLRenderer({
        canvas: picture,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
      marks.visible = false;
      try {
        offscreen.setPixelRatio(1);
        offscreen.setSize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, false);
        offscreen.outputColorSpace = three.SRGBColorSpace;
        offscreen.setClearColor(0x000000, 0);
        const side = camera.position.clone().sub(controls.target).normalize();
        const distance = fitDistance(room, [side.x, side.y, side.z], 1);
        const shot = new three.PerspectiveCamera(
          VIEW_FOV,
          1,
          distance / 100,
          distance * 20,
        );
        shot.position.copy(side.multiplyScalar(distance));
        shot.lookAt(0, 0, 0);
        offscreen.render(scene, shot);
        return await new Promise<Blob | null>((resolve) => {
          picture.toBlob(resolve, "image/png");
        });
      } finally {
        marks.visible = true;
        offscreen.dispose();
        offscreen.forceContextLoss();
      }
    },
    dispose: () => {
      animations.clear();
      cancelAnimationFrame(running);
      observer?.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      controls.removeEventListener("change", draw);
      controls.removeEventListener("start", onStart);
      controls.dispose();
      // Its own materials back in place, so they are disposed of as well.
      for (const { object: part, own } of drawn.flat()) part.material = own;
      disposeTree(scene);
      for (const material of [
        ghostFace,
        ghostLine,
        markLine,
        markDot,
        ...colored.values(),
      ]) {
        material.dispose();
      }
      markDot.alphaMap?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}

/** A round dot: points are drawn as squares otherwise. */
function dotTexture(three: typeof THREE) {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#fff";
    context.beginPath();
    context.arc(16, 16, 14, 0, 2 * Math.PI);
    context.fill();
  }
  return new three.CanvasTexture(canvas);
}
