import type * as THREE from "three";
import { cadFormatOf } from "../cad-formats";
import type { PreviewSource } from "../types";
import { type CadModel, type CadNode, readCadModel } from "./model-cad";
import { isMeshFormat, type MeshPart, parseMeshOffThread } from "./model-mesh";
import { type ModelPart, modelPartsOf, type PartNode } from "./model-parts";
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

export type OpenModel = {
  parts: ModelPart[];
  measures: ModelMeasures;
  setWireframe: (on: boolean) => void;
  resetView: () => void;
  /** Turns the model by these angles, in radians. */
  turn: (round: number, over: number) => void;
  /** Above 1 moves closer. */
  zoom: (factor: number) => void;
  /** Off: the pointer and touch scroll the page instead. */
  setInteractive: (on: boolean) => void;
  setHiddenBodies: (hidden: ReadonlySet<number>) => void;
  /** The current view as a PNG. */
  capture: () => Promise<Blob | null>;
  /** A square PNG from the current side, the whole model in frame. */
  captureThumbnail: () => Promise<Blob | null>;
  dispose: () => void;
};

/** The model held nothing the viewer can draw. */
class EmptyModelError extends Error {}

const NEUTRAL = 0xb8c2bd;
/** Edge lines of a CAD file read in the page: above this they cost too much. */
const MAX_EDGE_TRIANGLES = 300_000;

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
  };
}

/** The name the file gave: three.js changes and numbers its own. */
function nameOf(object: THREE.Object3D): string {
  const given = object.userData.name;
  return typeof given === "string" ? given : object.name;
}

/** A glTF scene: one of the server's own web models, or anyone's. */
function loadedGltf(scene: THREE.Object3D): Loaded {
  const bodies: THREE.Object3D[] = [];
  const isBody = (object: THREE.Object3D) =>
    object.userData.body !== undefined ||
    (object as THREE.Mesh).isMesh === true;
  const node = (object: THREE.Object3D): PartNode => {
    const own: Array<{ name: string; body: number }> = [];
    const children: PartNode[] = [];
    for (const child of object.children) {
      if (isBody(child)) {
        own.push({ name: nameOf(child), body: bodies.length });
        bodies.push(child);
        // A mesh may carry further meshes of its own in anyone's file.
        if (child.userData.body === undefined && child.children.length > 0) {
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
      bodies: own,
      children,
    };
  };
  const tree = node(scene);
  const ours = scene.children.find((child) => "converted" in child.userData);
  return {
    object: scene,
    bodies,
    tree,
    unit: 1000,
    zUp: false,
    measureZUp: ours !== undefined && ours.rotation.x !== 0,
    solid: ours?.userData.cad === true,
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
    return loadedGltf(gltf.scene);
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
    const loaded = loadedGltf(new ThreeMFLoader().parse(data));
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
  } catch (error) {
    disposeTree(scene);
    throw error;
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
  const frame = () => {
    const distance = fitDistance(box, HOME_DIRECTION, camera.aspect);
    camera.position.set(...HOME_DIRECTION).multiplyScalar(distance);
    const radius = size.length() / 2;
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

  const offset = new three.Vector3();
  const around = new three.Spherical();

  return {
    parts: modelPartsOf(loaded.tree),
    measures,
    setWireframe: (on) => {
      object.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        for (const material of Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material]) {
          (material as THREE.MeshStandardMaterial).wireframe = on;
        }
      });
      draw();
    },
    resetView: () => {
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
    setHiddenBodies: (hidden) => {
      bodies.forEach((body, at) => {
        body.visible = !hidden.has(at);
      });
      draw();
    },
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
      try {
        offscreen.setPixelRatio(1);
        offscreen.setSize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, false);
        offscreen.outputColorSpace = three.SRGBColorSpace;
        offscreen.setClearColor(0x000000, 0);
        const side = camera.position.clone().sub(controls.target).normalize();
        const distance = fitDistance(box, [side.x, side.y, side.z], 1);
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
        offscreen.dispose();
        offscreen.forceContextLoss();
      }
    },
    dispose: () => {
      observer?.disconnect();
      controls.removeEventListener("change", draw);
      controls.removeEventListener("start", onStart);
      controls.dispose();
      disposeTree(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
