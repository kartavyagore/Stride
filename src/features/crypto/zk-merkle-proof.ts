/**
 * Privacy-Preserving Zero-Knowledge-Style Merkle Proof of Workout.
 *
 * Commits every GPS segment into a salted binary SHA-256 Merkle Tree using Web Crypto API
 * (works identically in browser, Node.js, and Vitest — zero external packages, 0 KB downloads).
 *
 * Public proof artifact NEVER includes raw latitude, longitude, street names, or polylines.
 * Third parties can cryptographically verify the Merkle root and public claims independently
 * without learning where you live or run.
 */

export interface ZkSegmentCommitmentInput {
  seq: number;
  timeBucketSec: number;
  distDeltaM: number;
  elevDeltaM: number;
  speedMps: number;
}

export interface ZkPublicClaims {
  version: 1;
  sportType: "running" | "walking" | "hiking" | "cycling";
  dateWindow: string; // YYYY-MM-DD (UTC date only, no exact home departure timestamp)
  distanceBandKm: string; // e.g. "2.5–3.0 km"
  durationSec: number;
  pointCount: number;
  physicsIntegrityPct: number;
  elevationGainBandM: string;
}

export interface ZkInclusionProof {
  leafIndex: number;
  leafHash: string;
  siblings: Array<{ hash: string; position: "left" | "right" }>;
}

export interface ZkWorkoutProof {
  algorithm: "SHA-256-MERKLE-SALTED-V1";
  merkleRoot: string;
  claimsHash: string;
  claims: ZkPublicClaims;
  leafCount: number;
  sampleProofs: ZkInclusionProof[];
  generatedAt: string;
}

function bytesToHex(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (let i = 0; i < arr.length; i++) {
    out += arr[i].toString(16).padStart(2, "0");
  }
  return out;
}

async function sha256Hex(input: string): Promise<string> {
  const enc = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", enc);
  return bytesToHex(digest);
}

function randomSaltHex(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

function toDistanceBand(distanceMeters: number): string {
  const km = Math.max(0, distanceMeters / 1000);
  const step = km < 5 ? 0.5 : 1;
  const lo = Math.floor(km / step) * step;
  const hi = lo + step;
  return `${lo.toFixed(step < 1 ? 1 : 0)}–${hi.toFixed(step < 1 ? 1 : 0)} km`;
}

function toElevationBand(gainM: number): string {
  const g = Math.max(0, gainM);
  const step = 25;
  const lo = Math.floor(g / step) * step;
  return `${lo}–${lo + step} m`;
}

function canonicalClaims(claims: ZkPublicClaims): string {
  return JSON.stringify({
    version: claims.version,
    sportType: claims.sportType,
    dateWindow: claims.dateWindow,
    distanceBandKm: claims.distanceBandKm,
    durationSec: claims.durationSec,
    pointCount: claims.pointCount,
    physicsIntegrityPct: claims.physicsIntegrityPct,
    elevationGainBandM: claims.elevationGainBandM,
  });
}

async function buildMerkleLayers(leafHashes: string[]): Promise<string[][]> {
  const layers: string[][] = [leafHashes];
  let current = leafHashes;
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += 2) {
      const left = current[i];
      const right = i + 1 < current.length ? current[i + 1] : left;
      next.push(await sha256Hex(`node:${left}:${right}`));
    }
    layers.push(next);
    current = next;
  }
  return layers;
}

function extractProof(layers: string[][], leafIndex: number): ZkInclusionProof {
  const siblings: Array<{ hash: string; position: "left" | "right" }> = [];
  let idx = leafIndex;
  for (let level = 0; level < layers.length - 1; level++) {
    const row = layers[level];
    const isRight = idx % 2 === 1;
    const siblingIdx = isRight ? idx - 1 : idx + 1;
    const sibHash = siblingIdx < row.length ? row[siblingIdx] : row[idx];
    siblings.push({ hash: sibHash, position: isRight ? "left" : "right" });
    idx = Math.floor(idx / 2);
  }
  return {
    leafIndex,
    leafHash: layers[0][leafIndex],
    siblings,
  };
}

/**
 * Generates a location-hidden Merkle proof commitment for an activity.
 * Note: NO raw lat/lng values are accepted into or emitted from the proof artifact.
 */
export async function generateZkWorkoutProof(params: {
  sportType: ZkPublicClaims["sportType"];
  startedAtIso: string;
  distanceMeters: number;
  movingTimeSec: number;
  elevationGainM: number;
  physicsIntegrityPct: number;
  segments: ZkSegmentCommitmentInput[];
}): Promise<ZkWorkoutProof> {
  const parsedDate = Date.parse(params.startedAtIso);
  const dateWindow = Number.isFinite(parsedDate)
    ? new Date(parsedDate).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const claims: ZkPublicClaims = {
    version: 1,
    sportType: params.sportType,
    dateWindow,
    distanceBandKm: toDistanceBand(params.distanceMeters),
    durationSec: Math.max(0, Math.round(params.movingTimeSec)),
    pointCount: params.segments.length,
    physicsIntegrityPct: Math.max(0, Math.min(100, Math.round(params.physicsIntegrityPct))),
    elevationGainBandM: toElevationBand(params.elevationGainM),
  };

  const claimsHash = await sha256Hex(`claims:${canonicalClaims(claims)}`);

  // Create salted leaf commitments bound to `claimsHash` so claims cannot be swapped independently
  const safeSegments =
    params.segments.length > 0
      ? params.segments
      : [{ seq: 0, timeBucketSec: 0, distDeltaM: 0, elevDeltaM: 0, speedMps: 0 }];

  const leafHashes: string[] = [];
  for (let i = 0; i < safeSegments.length; i++) {
    const seg = safeSegments[i];
    const salt = randomSaltHex(16);
    const seq = Number.isFinite(seg.seq) ? seg.seq : i;
    const bucket = Number.isFinite(seg.timeBucketSec) ? seg.timeBucketSec : 0;
    const distDelta = Number.isFinite(seg.distDeltaM) ? seg.distDeltaM : 0;
    const elevDelta = Number.isFinite(seg.elevDeltaM) ? seg.elevDeltaM : 0;
    const spd = Number.isFinite(seg.speedMps) ? seg.speedMps : 0;
    const payload = `leaf:${claimsHash}:${seq}:${bucket}:${distDelta.toFixed(1)}:${elevDelta.toFixed(1)}:${spd.toFixed(2)}:${salt}`;
    leafHashes.push(await sha256Hex(payload));
  }

  const layers = await buildMerkleLayers(leafHashes);
  const merkleRoot = layers[layers.length - 1][0];

  // Include boundary + midpoint selective-disclosure inclusion proofs (max 4 compact proofs)
  const indices = Array.from(
    new Set([
      0,
      Math.floor(leafHashes.length * 0.33),
      Math.floor(leafHashes.length * 0.66),
      leafHashes.length - 1,
    ])
  ).sort((a, b) => a - b);

  const sampleProofs = indices.map((idx) => extractProof(layers, idx));

  return {
    algorithm: "SHA-256-MERKLE-SALTED-V1",
    merkleRoot,
    claimsHash,
    claims,
    leafCount: leafHashes.length,
    sampleProofs,
    generatedAt: new Date().toISOString(),
  };
}

const HEX64_RE = /^[0-9a-f]{64}$/i;

/**
 * Independently verifies a ZkWorkoutProof's claims hash, tree depth, and every included Merkle branch.
 */
export async function verifyZkWorkoutProof(
  proof: ZkWorkoutProof
): Promise<{ valid: boolean; checkedLeaves: number; reason?: string }> {
  if (!proof || proof.algorithm !== "SHA-256-MERKLE-SALTED-V1") {
    return { valid: false, checkedLeaves: 0, reason: "Unsupported proof algorithm." };
  }
  if (!proof.merkleRoot || !proof.claimsHash || !proof.claims) {
    return { valid: false, checkedLeaves: 0, reason: "Missing required proof fields." };
  }
  if (proof.claims.version !== 1) {
    return { valid: false, checkedLeaves: 0, reason: "Unsupported proof claims version." };
  }
  if (!HEX64_RE.test(proof.merkleRoot) || !HEX64_RE.test(proof.claimsHash)) {
    return { valid: false, checkedLeaves: 0, reason: "Malformed root or claims hash." };
  }
  if (!Number.isInteger(proof.leafCount) || proof.leafCount < 1) {
    return { valid: false, checkedLeaves: 0, reason: "Invalid leafCount." };
  }

  const recomputedClaimsHash = await sha256Hex(`claims:${canonicalClaims(proof.claims)}`);
  if (recomputedClaimsHash !== proof.claimsHash) {
    return { valid: false, checkedLeaves: 0, reason: "Public claims hash mismatch (claims were tampered)." };
  }

  if (!Array.isArray(proof.sampleProofs) || proof.sampleProofs.length === 0) {
    return { valid: false, checkedLeaves: 0, reason: "No Merkle inclusion proofs provided." };
  }

  const expectedDepth = proof.leafCount === 1 ? 0 : Math.ceil(Math.log2(proof.leafCount));
  const seenLeafIndices = new Set<number>();

  for (const branch of proof.sampleProofs) {
    if (
      !Number.isInteger(branch.leafIndex) ||
      branch.leafIndex < 0 ||
      branch.leafIndex >= proof.leafCount
    ) {
      return { valid: false, checkedLeaves: 0, reason: "Leaf index out of range." };
    }
    if (seenLeafIndices.has(branch.leafIndex)) {
      return { valid: false, checkedLeaves: 0, reason: `Duplicate inclusion proof for leaf #${branch.leafIndex}.` };
    }
    seenLeafIndices.add(branch.leafIndex);

    if (!HEX64_RE.test(branch.leafHash) || !Array.isArray(branch.siblings)) {
      return { valid: false, checkedLeaves: 0, reason: `Malformed inclusion proof at leaf #${branch.leafIndex}.` };
    }
    if (branch.siblings.length !== expectedDepth) {
      return {
        valid: false,
        checkedLeaves: 0,
        reason: `Invalid Merkle depth at leaf #${branch.leafIndex} (expected ${expectedDepth}, got ${branch.siblings.length}).`,
      };
    }

    let acc = branch.leafHash;
    for (const sib of branch.siblings) {
      if (!HEX64_RE.test(sib.hash) || (sib.position !== "left" && sib.position !== "right")) {
        return { valid: false, checkedLeaves: 0, reason: `Malformed sibling hash at leaf #${branch.leafIndex}.` };
      }
      acc =
        sib.position === "left"
          ? await sha256Hex(`node:${sib.hash}:${acc}`)
          : await sha256Hex(`node:${acc}:${sib.hash}`);
    }
    if (acc !== proof.merkleRoot) {
      return {
        valid: false,
        checkedLeaves: 0,
        reason: `Merkle branch verification failed at leaf #${branch.leafIndex}.`,
      };
    }
  }

  return { valid: true, checkedLeaves: proof.sampleProofs.length };
}
