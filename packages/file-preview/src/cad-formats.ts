// CAD exchange formats (solid models, not meshes). They show in the 3D
// viewer like mesh files, but a geometry kernel turns them into triangles
// first, so they get their own size limit and loader.

export type CadFormat = "step" | "iges" | "brep";

const CAD_EXTENSIONS: Readonly<Record<string, CadFormat>> = {
  step: "step",
  stp: "step",
  iges: "iges",
  igs: "iges",
  brep: "brep",
  brp: "brep",
};

/** The kernel's format name for a file extension, or null for non-CAD files. */
export function cadFormatOf(extension: string): CadFormat | null {
  return CAD_EXTENSIONS[extension.toLowerCase()] ?? null;
}

export function isCadExtension(extension: string): boolean {
  return cadFormatOf(extension) !== null;
}
