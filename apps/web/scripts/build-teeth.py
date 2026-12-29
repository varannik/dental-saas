"""Builds public/models/teeth.bin, the 3D teeth and jaws, from BodyParts3D.

Source: BodyParts3D, (c) The Database Center for Life Science, licensed under CC Attribution 4.0
International. https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html

    pip install numpy scipy trimesh networkx shapely embreex scikit-image fast-simplification
    unzip isa_BP3D_4.0_obj_99.zip
    python build-teeth.py isa_BP3D_4.0_obj_99 ../public/models/teeth.bin

What is changed: the bite is levelled, one side is mirrored to the other, meshes are smoothed
and reduced, and shading between the teeth is baked in. The source has no third molars; they are
made from the second molars.

The file: a uint32 with the length of a JSON header, the header, then the arrays it points to.
Millimetres; x to the viewer's right (the patient's left), y up, z towards the viewer.
"""

import json
import struct
import sys
from pathlib import Path

import numpy as np
import trimesh
from scipy import ndimage
from skimage.measure import marching_cubes
from trimesh.transformations import rotation_matrix

SOURCE, TARGET = Path(sys.argv[1]), Path(sys.argv[2])

# By FDI number, from the patient's left side, where the source meshes are cleaner.
TEETH = {
    "11": "FJ1265", "12": "FJ1266", "13": "FJ1267", "14": "FJ1262",
    "15": "FJ1264", "16": "FJ1261", "17": "FJ1263",
    "41": "FJ1258", "42": "FJ1259", "43": "FJ1260", "44": "FJ1255",
    "45": "FJ1257", "46": "FJ1254", "47": "FJ1256",
}
JAWS = {"upper": ["FJ3375"], "lower": ["FJ3289"]}
# The crown's share of the whole length, from typical adult measurements.
CROWN = {"1": [0.44, 0.41, 0.37, 0.38, 0.38, 0.38, 0.4, 0.4], "4": [0.42, 0.4, 0.4, 0.38, 0.37, 0.36, 0.37, 0.4]}
# Turns the bite level: this skull looks slightly up.
LEVEL = np.radians(-9.0)
MIDLINE, FACES = -0.65, 3600


def load(name):
    mesh = trimesh.load(SOURCE / f"{name}.obj", process=True, force="mesh")
    x, y, z = mesh.vertices.T
    mesh.vertices = np.c_[x - MIDLINE, z - 1455, -y - 150]
    # The new axes keep the handedness, so faces still point outwards.
    mesh.apply_transform(rotation_matrix(LEVEL, [1, 0, 0]))
    return mesh


def largest(mesh):
    return max(mesh.split(only_watertight=False), key=lambda part: len(part.faces))


def solid(mesh, faces, cell=0.2):
    """A tooth or jaw as one closed solid. The source surfaces have small holes and loose points."""
    fine = mesh.subdivide().subdivide()
    voxels = fine.voxelized(cell)
    grid = np.pad(voxels.matrix, 6)
    grid = ndimage.binary_closing(grid, iterations=3)
    grid = ndimage.binary_fill_holes(grid)
    # The shell of voxels is half a cell outside the surface.
    distance = ndimage.distance_transform_edt(grid) - ndimage.distance_transform_edt(~grid)
    points, index, _, _ = marching_cubes(ndimage.gaussian_filter(distance, 1.1), 0.5)
    result = trimesh.Trimesh(voxels.indices_to_points(points - 6), index)
    trimesh.smoothing.filter_taubin(result, lamb=0.5, nu=0.52, iterations=20)
    return reduced(result, faces)


def reduced(mesh, faces):
    mesh = mesh.simplify_quadric_decimation(face_count=faces)
    mesh.merge_vertices()
    mesh.fix_normals()
    return mesh


def mirrored(mesh):
    copy = mesh.copy()
    copy.vertices = copy.vertices * [-1, 1, 1]
    copy.faces = copy.faces[:, ::-1]
    return copy


def unit(v):
    return v / np.linalg.norm(v)


def frame(mesh, upper):
    """The long axis, pointing at the biting surface."""
    points = mesh.sample(4000, seed=1)
    _, _, axes = np.linalg.svd(points - points.mean(0), full_matrices=False)
    axis = axes[0]
    return axis if (axis[1] < 0) == upper else -axis


teeth = {name: mirrored(solid(largest(load(file)), FACES)) for name, file in TEETH.items()}

for quadrant in "14":
    upper = quadrant == "1"
    six, seven = teeth[quadrant + "6"], teeth[quadrant + "7"]
    axis = frame(seven, upper)
    step = seven.centroid - six.centroid
    third = seven.copy()
    third.apply_translation(-seven.centroid)
    third.apply_scale(0.9)
    if upper:
        third.apply_transform(rotation_matrix(np.radians(8), [1, 0, 0]))
        third.apply_translation(seven.centroid + unit(step) * 9.6 + [0.6, 0, 0])
    else:
        third.apply_transform(rotation_matrix(np.radians(8), [1, 0, 0]))
        third.apply_translation(seven.centroid + unit(step) * 11.2 + [-0.6, 0.6, 0])
    teeth[quadrant + "8"] = third

parts, blob = [], bytearray()


def put(array):
    while len(blob) % 4:
        blob.append(0)
    offset = len(blob)
    blob.extend(array.tobytes())
    return offset


def write(name, mesh, origin, shade, extra):
    local = mesh.vertices - origin
    scale = float(np.abs(local).max() / 32767)
    parts.append(
        {
            "name": name,
            "scale": scale,
            "vertices": len(local),
            "indices": len(mesh.faces) * 3,
            "positions": put(np.round(local / scale).astype("<i2")),
            "index": put(mesh.faces.astype("<u2")),
            **({"shade": put(np.round(shade * 255).astype("u1"))} if shade is not None else {}),
            **extra,
        }
    )


everything = trimesh.util.concatenate([m for t in teeth.values() for m in (t, mirrored(t))])
random = np.random.default_rng(1)


def ambient(mesh, rays=96, reach=7.0):
    """How open each point is: 1 in the open, less between two teeth."""
    normals = mesh.vertex_normals
    directions = random.normal(size=(len(normals), rays, 3))
    directions /= np.linalg.norm(directions, axis=2, keepdims=True)
    directions = directions + normals[:, None] * 1.001
    directions /= np.linalg.norm(directions, axis=2, keepdims=True)
    starts = np.repeat(mesh.vertices + normals * 0.05, rays, axis=0)
    flat = directions.reshape(-1, 3)
    hits, ray, _ = everything.ray.intersects_location(starts, flat, multiple_hits=False)
    blocked = np.zeros(len(flat))
    distance = np.linalg.norm(hits - starts[ray], axis=1)
    blocked[ray] = np.clip(1 - distance / reach, 0, 1)
    return 1 - blocked.reshape(-1, rays).mean(1)


def canals(mesh, neck, axis, root):
    """A line down the middle of each root, from its tip to the neck."""

    def centres(depth):
        cut = mesh.section(plane_origin=neck - axis * depth, plane_normal=axis)
        if cut is None:
            return []
        loops = [loop for loop in cut.discrete if len(loop) > 5]
        big = max((np.ptp(loop, axis=0).max() for loop in loops), default=0)
        return [loop.mean(0) for loop in loops if np.ptp(loop, axis=0).max() > 0.3 * big]

    lines = [[tip] for tip in centres(root * 0.8)]
    for depth in np.linspace(root * 0.72, root * 0.08, 9):
        found = centres(depth)
        for line in lines:
            if found:
                line.append(min(found, key=lambda point: np.linalg.norm(point - line[-1])))
    return [np.round(np.array(line) - neck, 2).tolist() for line in lines]


for name in sorted(teeth):
    mesh = teeth[name]
    upper, place = name[0] == "1", int(name[1])
    axis = frame(mesh, upper)
    along = mesh.vertices @ axis
    top, bottom = along.max(), along.min()
    length = top - bottom
    crown = length * CROWN[name[0]][place - 1]
    height = top - crown
    ring = mesh.vertices[np.abs(along - height) < 0.6]
    neck = (ring.min(0) + ring.max(0)) / 2
    neck += axis * (height - neck @ axis)
    # Mesial: along the arch, towards the tooth before this one.
    if place == 1:
        mesial = np.array([1.0, 0, 0])
    else:
        mesial = teeth[f"{name[0]}{place - 1}"].centroid - mesh.centroid
        if place < 8:
            mesial = unit(mesial) + unit(mesh.centroid - teeth[f"{name[0]}{place + 1}"].centroid)
    mesial = unit(mesial - axis * (mesial @ axis))
    buccal = np.cross(axis, mesial) if upper else np.cross(mesial, axis)
    if buccal @ (neck - [0, neck[1], -15]) < 0:
        buccal = -buccal
    body = mesh.vertices[along > height] - neck
    write(
        name,
        mesh,
        neck,
        ambient(mesh),
        {
            "neck": np.round(neck, 3).tolist(),
            "occlusal": np.round(axis, 4).tolist(),
            "mesial": np.round(mesial, 4).tolist(),
            "buccal": np.round(buccal, 4).tolist(),
            "crown": round(float(crown), 2),
            "root": round(float(length - crown), 2),
            "width": round(float(np.ptp(body @ mesial)), 2),
            "depth": round(float(np.ptp(body @ buccal)), 2),
            "canals": canals(mesh, neck, axis, length - crown),
        },
    )
    print(name, len(mesh.vertices), len(mesh.faces), {k: parts[-1][k] for k in ("neck", "occlusal", "crown", "root", "width", "depth")}, len(parts[-1]["canals"]))

for name, files in JAWS.items():
    mesh = load(files[0])
    if name == "upper":
        mesh = trimesh.util.concatenate([mesh, mirrored(mesh)])
    mesh = largest(solid(mesh, 14000, cell=0.6))
    write(name, mesh, np.zeros(3), None, {})
    print(name, len(mesh.vertices), len(mesh.faces), mesh.bounds.round(1).tolist())

header = json.dumps({"parts": parts}, separators=(",", ":")).encode()
header += b" " * (-len(header) % 4)
TARGET.write_bytes(struct.pack("<I", len(header)) + header + bytes(blob))
print(TARGET, TARGET.stat().st_size)
