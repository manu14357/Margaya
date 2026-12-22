# Margaya geometry service

An optional program next to the Margaya API. It reads a CAD or mesh file and
answers with a small web model, a picture, the parts tree, the dimensions and
tolerances written in the file, and the mass. It can also check whether parts
overlap, at rest or along a straight move.

One request in, one answer out. The service keeps nothing, has no database and
knows nothing about workspaces or people. Margaya works without it: the API
then uses its built-in converter.

- [Contract](#contract)
- [Settings](#settings)
- [Run it](#run-it)
- [Safety](#safety)
- [Develop](#develop)
- [Known limits](#known-limits)

## Contract

Lengths are millimetres, areas mm², volumes mm³, masses kilograms and angles
degrees. Coordinates outside the GLB are the file's own: Z up for STEP, IGES,
BREP, STL and OBJ. glTF files are turned from metres and Y up to millimetres
and Z up.

### `GET /health`

No token. `200` with:

```json
{ "status": "ok", "version": "1.5.0", "kernel": "OpenCASCADE 7.8.1" }
```

### `POST /v1/convert`

`Authorization: Bearer <GEOMETRY_SERVICE_TOKEN>`, JSON body:

```json
{
  "sourceUrl": "http://api:1337/api/storage/source/…",
  "fileName": "gearbox.step",
  "outputs": ["glb", "tree", "thumbnail", "pmi", "mass"],
  "densityKgPerM3": 7850,
  "limits": { "maxSeconds": 120 }
}
```

- `fileName` helps to name the model. The format is read from the bytes; the
  extension decides only when the bytes do not say.
- `outputs` may hold any of the five, at least one.
- `densityKgPerM3` is optional. Without it `massKg` is `null`.
- `limits` is optional and may only lower the service's own limits:
  `maxBytes`, `maxParts`, `maxTriangles`, `maxMemoryMb`, `maxSeconds`,
  `maxGlbBytes`.

Unknown fields are refused with `400`.

Formats: STEP (AP203, AP214, AP242), IGES, OpenCASCADE BREP, STL (text and
binary), OBJ, GLB, and glTF with its data inside the file.

The answer is `200` `multipart/form-data`. The `result` part is always first;
the others are there only when asked for and possible.

| Part | Type | What |
| --- | --- | --- |
| `result` | `application/json` | see below |
| `model.glb` | `model/gltf-binary` | web model (field name and file name are both `model.glb`) |
| `thumbnail.png` | `image/png` | 512 × 512 picture on a clear background |

```jsonc
{
  "format": "step",              // step | iges | brep | stl | obj | gltf
  "unit": "mm",                  // always; every number below is in it
  "sourceUnit": "inch",          // what the file says, or null
  "bounds": { "min": [0, 0, 0], "max": [100, 60, 20] },
  "partCount": 12,               // part instances
  "triangles": 18230,            // in the GLB, each repeated part counted once
  "tree": { … },                 // null when not asked for
  "pmi": [ … ],                  // null when not asked for, [] when the file has none
  "mass": { … },                 // null when not asked for
  "warnings": [ { "code": "part_boxed", "message": "…", "partIds": ["…"] } ],
  "timings": { "downloadMs": 40, "readMs": 310, "meshMs": 120, "writeMs": 35, "totalMs": 540 }
}
```

#### `tree`

One root node; each instance of a part or sub-assembly is its own node.

```jsonc
{
  "id": "p_3f9c0a71d2be4c58",     // stable, see below
  "kind": "assembly",            // assembly | part
  "name": "Gearbox",
  "colour": "#8a9ba8",           // sRGB, or null
  "shape": "s_91b2…",            // hash of the geometry
  "count": 4,                    // instances of this same shape in the whole model
  "transform": [ … 16 numbers … ], // column-major 4 × 4, mm, world space
  "bounds": { "min": [ … ], "max": [ … ] }, // world space
  "volumeMm3": 1234.5,           // null when a part is not closed
  "children": [ … ]              // empty for a part
}
```

- **`id`** comes from the names on the path from the root, plus a number for
  brothers with the same name. Moving, recolouring or reshaping a part keeps
  its id. A part without a usable name uses its `shape` instead of a name. The
  recipe is fixed: a change to it would break stored links.
- **`shape`** depends on the geometry only, not on the place or the name. Two
  equal parts have the same `shape`, in one file and across two files written
  the same way. Its measures are compared to a hundredth of a micron, so the
  same part saved in another unit or by another program can get another
  `shape` (its `id` stays when it has a name). For an
  assembly it is made of its children and how they sit to each other. So two
  revisions compare like this: the same `id` with another `shape` was changed,
  with another `transform` was moved.
- `transform` places the part's own coordinates in the world. The world place
  of a child already includes its parents.

#### `model.glb`

Standard glTF 2.0: metres and Y up. The first scene has one root node that
turns and scales (`extras: { "converted": 1, "cad": true }`, `cad` is false for
mesh files). Below it the nodes mirror the tree one to one, in millimetres and
Z up, each with `name` and `extras.partId`. The part nodes hold the mesh.
Repeated parts share one mesh. A mesh has one primitive per colour and, for
CAD files, one `LINES` primitive with the real edges.

Extensions used and required: `EXT_meshopt_compression` and
`KHR_mesh_quantization`. A reader needs the meshopt decoder.

When the file would be larger than `maxGlbBytes`, the meshes are simplified
until it fits and a warning says so. `volumeMm3` and `mass` are not affected.

#### `pmi`

Read from STEP AP242. One flat list:

```jsonc
{
  "id": "m_…",
  "kind": "dimension",           // dimension | tolerance | datum | note
  "type": "diameter",            // see below
  "text": "⌀10 +0.1 / −0.05",    // ready to show
  "nominal": 10,
  "upper": 0.1,                  // signed deviation from nominal, or null
  "lower": -0.05,
  "unit": "mm",                  // mm | deg, null for datums and notes
  "modifiers": ["maximum_material"],
  "datums": ["A", "B"],          // in order; for a datum its own letter
  "partIds": ["p_…"],
  "position": [10, 20, 0]        // world mm, or null
}
```

- Dimension types: `linear`, `diameter`, `radius`, `angle`, `length`,
  `thickness`, `other`.
- Tolerance types are the ISO 1101 names (`flatness`, `position`,
  `perpendicularity`, …). They have `nominal` 0, `lower` 0 and `upper` the
  tolerance value, so the limits are always `nominal + lower` to
  `nominal + upper`.
- A fit such as H7 is in `modifiers` as `fit:H7`.

#### `mass`

```jsonc
{
  "massKg": 0.942,               // null without a density or a volume
  "volumeMm3": 120000,           // null when no part is closed
  "areaMm2": 23200,
  "centreOfGravity": [50, 30, 10],
  "densityKgPerM3": 7850
}
```

Overlapping parts are counted twice, as they would be on a scale.

### `POST /v1/interference`

```json
{
  "sourceUrl": "http://api:1337/api/storage/source/…",
  "fileName": "gearbox.step",
  "pairs": [["p_1…", "p_2…"]],
  "motion": { "partIds": ["p_1…"], "direction": [0, 0, 1], "distanceMm": 80 }
}
```

- Ids are the tree's part or assembly ids; an assembly stands for all its parts.
- Without `pairs` and `motion`, every two parts whose boxes meet are checked.
- With `pairs`, only those.
- With `motion`, the named parts move together in a straight line and are
  checked against all others. A part that already overlaps at the start counts
  only when the overlap grows, so a pressed pin can be pulled out.
- `pairs` and `motion` together: only those pairs, along the move. In each
  pair one side must move and the other stand still.
- `fileName` and `limits` work as for `convert`.

```jsonc
{
  "contacts": [{ "a": "p_1…", "b": "p_2…", "depthMm": 0.8, "atMm": 12.5 }],
  "checkedPairs": 14,
  "truncated": false,
  "toleranceMm": 0.25,
  "warnings": []
}
```

- `depthMm` is how deep a point of one part lies inside the other.
- `atMm` is there only with `motion`: the distance moved when they first meet.
- Overlaps of less than `toleranceMm` are left out: round faces are checked as
  flat facets, so parts that only touch can overlap by that much.
- `truncated` is true when a limit on pairs or time ended the check early. The
  contacts found until then are in the answer.

### Errors

JSON `{ "code": "…", "message": "…" }`. Messages are for administrators and
never hold an address, a path or the file's content.

| Status | `code` | Try again? |
| --- | --- | --- |
| 400 | `bad_request`, `host_not_allowed` | no |
| 401 | `unauthorized` | no |
| 413 | `file_too_large`, `too_many_parts`, `too_many_triangles`, `memory_limit`, `output_too_large` | no |
| 415 | `unknown_format` | no |
| 422 | `unreadable`, `empty`, `crashed` | no |
| 422 | `source_unavailable`: the file could not be fetched | yes |
| 429 | `busy`, with `Retry-After` in seconds | yes |
| 500 | `internal` | yes |
| 504 | `time_limit` | no |

Warning codes: `part_boxed` (a part could not be meshed and is shown as its
box), `simplified`, `not_closed` (no volume for these parts), `unit_assumed`
(the file has no unit, millimetres are assumed), `textures_dropped`,
`pmi_failed`, `thumbnail_failed`.

## Settings

| Variable | Default | What |
| --- | --- | --- |
| `GEOMETRY_SERVICE_TOKEN` | required | The bearer token, at least 32 characters. Make one with `openssl rand -hex 32` and give the same one to the Margaya API. |
| `GEOMETRY_ALLOWED_HOSTS` | required | The only hosts files may come from, with commas: `api:1337, files.example.com`. An entry without a port allows 80 for http and 443 for https. |
| `GEOMETRY_PORT` | `8090` | Port to listen on. |
| `GEOMETRY_MAX_JOBS` | `1` | Jobs at the same time. Each may use the whole memory limit. |
| `GEOMETRY_JOB_THREADS` | cores, at most 4 | Threads for meshing in one job. |
| `GEOMETRY_MAX_FILE_MB` | `256` | Largest source file. |
| `GEOMETRY_MAX_PARTS` | `5000` | Most part instances. |
| `GEOMETRY_MAX_TRIANGLES` | `5000000` | Most triangles, each repeated part counted once. |
| `GEOMETRY_MAX_MEMORY_MB` | `3072` | Memory of one job. |
| `GEOMETRY_MAX_SECONDS` | `300` | Time of one job, fetching the file included. |
| `GEOMETRY_MAX_GLB_MB` | `50` | Largest web model. |
| `GEOMETRY_WORK_DIR` | `/tmp` | Where a job keeps its files while it runs. |

## Run it

```sh
docker build -t margaya-geometry services/geometry

docker run -d --name margaya-geometry \
  --read-only --tmpfs /tmp:size=1g,mode=1777 \
  --cap-drop ALL --security-opt no-new-privileges \
  --memory 5g \
  -e GEOMETRY_SERVICE_TOKEN="$(openssl rand -hex 32)" \
  -e GEOMETRY_ALLOWED_HOSTS=api:1337 \
  margaya-geometry
```

Put it on the internal network next to the API. It needs no way in from
outside, and no way out except to the hosts in the list.

**Memory:** the container needs `GEOMETRY_MAX_JOBS` × (`GEOMETRY_MAX_MEMORY_MB`
+ the largest file + the largest web model), plus about 300 MB. The work folder
in memory (`tmpfs`) counts too.

The program writes one line of JSON for each job: kind, outcome, bytes and
time. It never logs an address or a file name.

## Safety

The files come from strangers and a large C++ library reads them. So:

- **Token.** Every address except `/health` needs it. It is compared in
  constant time, and before anything else of the request is read.
- **Hosts.** Only the hosts and ports in the list are asked, over http or
  https. Redirects are not followed and proxy settings are ignored. A name that
  leads to a link-local address (where cloud machines keep their credentials)
  is refused.
- **One process per job.** A crash or a hang ends that process only. It has
  its own limits for memory, processor time and file size, and is killed when
  the time is over, when the caller hangs up or when the service stops.
- **A closed process.** The job's process gets no environment, so no token. It
  cannot open a network connection, start a program or look into another
  process, whatever a file makes it do.
- **Nothing stays.** The job's folder is removed with everything in it,
  whatever happened. A new start removes what a killed service left.
- **Container.** A normal user (10001), no capabilities, a read-only disk.

## Develop

| Folder | What |
| --- | --- |
| `core` | Everything that needs no CAD kernel: requests, limits, hosts, ids, tree, mesh files, web model, picture, overlap depth. |
| `kernel` | The C++ bridge to OpenCASCADE and FCL. `cpp/samples.cpp` writes the test files. |
| `service` | The program: HTTP, fetching, and the job's process. |

`core` builds and tests anywhere, also on Windows and macOS:

```sh
cargo test -p margaya-geometry-core
```

The other two need Linux with the packages named in the `Dockerfile`:

```sh
docker build --target test services/geometry
```

The tests make their own files: CAD files with the kernel, mesh files by hand.
To look at them, run
`cargo run -p margaya-geometry-kernel --features samples --example sample -- <folder>`.

Two things are fixed, because Margaya stores what they give: the recipe for
`id` and `shape` in `core/src/outline.rs`, and the numbers a shape is known by
in `measure` in `kernel/cpp/model.cpp`.

Licences of everything used: [THIRD-PARTY.md](./THIRD-PARTY.md).

## Known limits

- OpenCASCADE gives plus/minus deviations without their sign, so `upper` is
  always given as plus and `lower` as minus; a dimension with both deviations
  on one side (such as +0.1/+0.3) comes out wrong. One-sided tolerances and
  some newer AP242 presentations are read only as far as OpenCASCADE reads
  them. A person should check dimensions before they are
  used for an inspection.
- glTF files with Draco or meshopt compression are refused, as is a glTF file
  with its data in other files.
- An overlap is measured on flat facets and at sample points, so `depthMm` is a
  close estimate and never more than the real depth plus the tolerance.
- Copies of one solid in a file without an assembly tree become separate parts
  with separate `shape`s when the exporter wrote each copy in its place.
- A move is checked in small steps. Parts thinner than half a millimetre can be
  stepped over.
