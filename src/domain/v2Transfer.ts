import { z } from "zod";
import { offsetProfiles } from "./blockOffsets";
import {
  cameraLatticeParity,
  faceCornersLattice,
  orientationEdgeGeometry,
  projectCamera,
  vectorForFaceDirection,
} from "./geometry";
import { variantsForFace } from "./references";
import {
  searchDirections,
  textureAlgorithms,
  type FaceDirection,
  type Matrix3x4,
  type MeshFace,
  type Point3,
  type TextureVariant,
} from "./types";
import { createEmptyDocument } from "../store/editorStore";

export const v2Origin = "https://v2.coordsfinder.com";

const faceDirections = z.enum(["up", "down", "north", "south", "east", "west"]);
const position = z.tuple([z.number().int(), z.number().int(), z.number().int()]);
const range = z
  .tuple([z.number().int(), z.number().int()])
  .refine(([min, max]) => min <= max);
const nibble = z.number().int().min(0).max(15);
const projectSchema = z.object({
  image: z
    .instanceof(Blob)
    .refine((blob) => blob.size > 0 && (!blob.type || blob.type.startsWith("image/"))),
  name: z.string(),
  algorithm: z.enum(textureAlgorithms),
  gameVersion: z.string(),
  settings: z
    .object({
      bounds: z.object({ x: range, y: range, z: range }),
      directions: z
        .array(z.literal(searchDirections))
        .min(1)
        .refine((values) => new Set(values).size === values.length),
      errors: z.number().int().min(0),
    })
    .optional(),
  evidence: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("face"),
        position,
        block: z.string(),
        face: faceDirections,
        turn: z.number().int().min(0).max(3),
        mirror: z.boolean(),
        confirmed: z.boolean(),
      }),
      z.object({
        kind: z.literal("offset"),
        position,
        block: z.string(),
        x: nibble,
        y: nibble.optional(),
        z: nibble,
      }),
    ]),
  ),
  camera: z.array(z.number()).length(12).optional(),
  anchorFace: faceDirections.optional(),
});

type IncomingProject = z.infer<typeof projectSchema>;

export function transferId(hash: string) {
  const id = new URLSearchParams(hash.slice(1)).get("import-v2");
  return id && /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

export function receiveV2Project(
  id: string,
  onProject: (project: IncomingProject) => Promise<void>,
  onError: () => void,
) {
  const sender = window.opener as Window | null;
  if (!sender) return;

  async function receive(event: MessageEvent) {
    if (
      event.origin !== v2Origin ||
      event.source !== sender ||
      event.data?.id !== id ||
      event.data.type !== "webcoordsfinder:v2-project"
    )
      return;

    window.removeEventListener("message", receive);
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    );
    try {
      await onProject(projectSchema.parse(event.data.project));
      sender?.postMessage({ type: "webcoordsfinder:v1-imported", id }, v2Origin);
    } catch {
      onError();
      sender?.postMessage({ type: "webcoordsfinder:v1-error", id }, v2Origin);
    }
  }

  window.addEventListener("message", receive);
  sender.postMessage({ type: "webcoordsfinder:v1-ready", id }, v2Origin);
  return () => window.removeEventListener("message", receive);
}

function meshFace(id: string, position: Point3, direction: FaceDirection): MeshFace {
  const normal = vectorForFaceDirection(direction);
  return {
    id,
    normal,
    blockCoordinate: {
      x: position.x + Math.max(0, normal.x),
      y: position.y + Math.max(0, normal.y),
      z: position.z + Math.max(0, normal.z),
    },
  };
}

const horizontalFaces = ["north", "east", "south", "west"];

export function convertV2Project(project: IncomingProject, image: HTMLImageElement) {
  const document = createEmptyDocument();
  const { scanner, scene } = document;
  const yOffset = project.camera && !project.anchorFace ? -1 : 0;
  document.image = {
    key: crypto.randomUUID(),
    name: project.name,
    src: image.src,
    width: image.naturalWidth,
    height: image.naturalHeight,
    mime: project.image.type,
  };
  document.projectName = project.name.replace(/\.[^.]+$/, "").trim() || "Project from v2";
  scanner.textureAlgorithm = project.algorithm;
  if (project.algorithm !== "Bedrock") scanner.javaTextureAlgorithm = project.algorithm;
  scanner.exportFormat = "v2-toml";
  scanner.gameVersion = project.gameVersion;
  if (project.settings) {
    const { bounds, directions, errors } = project.settings;
    scanner.bounds = {
      xStart: bounds.x[0],
      xEnd: bounds.x[1],
      yStart: bounds.y[0] + yOffset,
      yEnd: bounds.y[1] + yOffset,
      zStart: bounds.z[0],
      zEnd: bounds.z[1],
    };
    scanner.directions = directions;
    scanner.errorTolerance = errors;
  }

  if (!project.camera) return { document, skipped: project.evidence.length };
  const matrix = project.camera.map(
    (value, index) =>
      value * (index < 4 ? image.naturalWidth : index < 8 ? image.naturalHeight : 1),
  ) as Matrix3x4;
  const anchor = meshFace(
    "v2-anchor",
    { x: 0, y: yOffset, z: 0 },
    project.anchorFace ?? "up",
  );
  const visible = (face: MeshFace) =>
    faceCornersLattice(face).every(
      ({ x, y, z }) => matrix[8] * x + matrix[9] * y + matrix[10] * z + matrix[11] > 0.001,
    );
  if (!visible(anchor)) return { document, skipped: project.evidence.length };

  scene.projection = { kind: "camera", matrix, rmsError: 0, maxError: 0 };
  scene.faces.push(anchor);
  if (cameraLatticeParity(scene) !== 1) {
    scene.faces = [];
    scene.projection = null;
    return { document, skipped: project.evidence.length };
  }
  scene.axisMapping = { a: "x+", b: "y+", c: "z+" };
  document.anchorFaceId = anchor.id;
  scene.worldUpIntent = {
    faceId: anchor.id,
    surfaceKind: anchor.normal.y > 0 ? "top" : anchor.normal.y < 0 ? "bottom" : "side",
    edge: anchor.normal.y
      ? null
      : ((["top", "right", "bottom", "left"] as const).find(
          (edge) => orientationEdgeGeometry(anchor, edge).direction.y > 0,
        ) ?? null),
  };

  const faceKey = (face: MeshFace) => JSON.stringify([face.blockCoordinate, face.normal]);
  const anchorKey = faceKey(anchor);
  const faces = new Map([[anchorKey, anchor]]);
  const labeledFaces = new Set<string>();
  const offsets: NonNullable<typeof document.offsets> = [];
  let skipped = 0;
  for (const [index, item] of project.evidence.entries()) {
    const coordinate = { x: item.position[0], y: item.position[1], z: item.position[2] };
    if (item.kind === "offset") {
      const model = Object.hasOwn(offsetProfiles, item.block)
        ? offsetProfiles[item.block]
        : undefined;
      if (
        project.algorithm === "Bedrock" ||
        !model ||
        (model.type === "XYZ" && item.y === undefined)
      ) {
        skipped++;
        continue;
      }
      offsets.push({
        id: `v2-offset-${index}`,
        blockId: item.block,
        modelIndex: 0,
        position: coordinate,
        nibbles: { x: item.x, y: model.type === "XYZ" ? item.y! : 0, z: item.z },
        tint: "#ffffff",
      });
      continue;
    }

    const candidate = meshFace(`v2-face-${index}`, coordinate, item.face);
    const key = faceKey(candidate);
    const variants = variantsForFace(item.block, item.face, project.algorithm);
    let turn = item.turn;
    const side = horizontalFaces.indexOf(item.face);
    if (project.algorithm === "Bedrock" && side >= 0) {
      const turns = scanner.directions.map((direction) =>
        (side + direction / 90) % 4 < 2 ? (4 - turn) % 4 : turn,
      );
      if (turns.some((value) => value !== turns[0])) {
        skipped++;
        continue;
      }
      turn = turns[0];
    }
    const variant = `${turn * 90}${item.mirror ? "-mirror" : ""}` as TextureVariant;
    if (
      !visible(candidate) ||
      !variants.includes(variant) ||
      (variants.length !== 2 && variants.length !== 4) ||
      labeledFaces.has(key)
    ) {
      skipped++;
      continue;
    }

    const face = key === anchorKey ? anchor : candidate;
    labeledFaces.add(key);
    faces.set(key, face);
    document.evidence.push({
      id: `v2-evidence-${index}`,
      faceId: face.id,
      latticeCoordinate: coordinate,
      localNormal: face.normal,
      blockId: item.block,
      stateCount: variants.length,
      selectedVariant: variant,
      reviewStatus: item.confirmed ? "confirmed" : "proposed",
    });
  }

  scene.faces = [...faces.values()];
  // Recreate editable calibration points from the projection v2 already fitted.
  const points = new Map(
    scene.faces
      .flatMap(faceCornersLattice)
      .map((point) => [`${point.x},${point.y},${point.z}`, point]),
  );
  scene.observations = [...points].map(([id, lattice]) => ({
    id,
    lattice,
    image: projectCamera(matrix, lattice),
    weight: 1,
  }));
  document.offsets = offsets;
  scanner.offsetsEnabled = offsets.length > 0;
  scanner.textureEnabled = !offsets.length || document.evidence.length > 0;
  return { document, skipped };
}
