import * as THREE from 'three';

export interface ParsedLayerGroup {
  layerId: number;
  paletteRow: number;
  geometry: THREE.BufferGeometry;
  vertexCount: number;
  triangleCount: number;
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
}

/**
 * Zero-copy binary parser for `.lmap` v1 spatial chunks produced by `pipeline/pack_tiles.py`.
 */
export function parseLmapBuffer(buffer: ArrayBuffer): ParsedLayerGroup[] {
  const view = new DataView(buffer);
  if (buffer.byteLength < 16) {
    throw new Error('Invalid LMAP buffer: too short');
  }
  const magic =
    String.fromCharCode(view.getUint8(0)) +
    String.fromCharCode(view.getUint8(1)) +
    String.fromCharCode(view.getUint8(2)) +
    String.fromCharCode(view.getUint8(3));
  if (magic !== 'LMAP') {
    throw new Error(`Invalid LMAP magic: ${magic}`);
  }
  const version = view.getUint32(4, true);
  if (version !== 1) {
    throw new Error(`Unsupported LMAP version: ${version}`);
  }
  const numGroups = view.getUint32(8, true);

  const groups: ParsedLayerGroup[] = [];
  let off = 16;

  for (let g = 0; g < numGroups; g++) {
    const layerId = view.getUint32(off, true);
    const paletteRow = view.getUint32(off + 4, true);
    const vertexCount = view.getUint32(off + 8, true);
    const indexCount = view.getUint32(off + 12, true);
    const indexBytes = view.getUint32(off + 16, true);
    const bboxMin: [number, number, number] = [
      view.getFloat32(off + 20, true),
      view.getFloat32(off + 24, true),
      view.getFloat32(off + 28, true),
    ];
    const bboxMax: [number, number, number] = [
      view.getFloat32(off + 32, true),
      view.getFloat32(off + 36, true),
      view.getFloat32(off + 40, true),
    ];
    off += 44;

    const posLen = vertexCount * 3;
    const positions = new Float32Array(buffer, off, posLen);
    off += posLen * 4;

    const normLen = vertexCount * 3;
    const normals = new Int8Array(buffer, off, normLen);
    off += (normLen + 3) & ~3;

    const c0Len = vertexCount * 4;
    const color0 = new Uint8Array(buffer, off, c0Len);
    off += c0Len;

    const color1 = new Uint8Array(buffer, off, c0Len);
    off += c0Len;

    let indices: Uint16Array | Uint32Array;
    if (indexBytes === 2) {
      indices = new Uint16Array(buffer, off, indexCount);
      off += (indexCount * 2 + 3) & ~3;
    } else {
      indices = new Uint32Array(buffer, off, indexCount);
      off += indexCount * 4;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3, true));
    geometry.setAttribute('aColor0', new THREE.BufferAttribute(color0, 4, true));
    geometry.setAttribute('aColor1', new THREE.BufferAttribute(color1, 4, true));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3(bboxMin[0], bboxMin[1], bboxMin[2]),
      new THREE.Vector3(bboxMax[0], bboxMax[1], bboxMax[2])
    );
    geometry.boundingSphere = new THREE.Sphere();
    geometry.boundingBox.getBoundingSphere(geometry.boundingSphere);

    groups.push({
      layerId,
      paletteRow,
      geometry,
      vertexCount,
      triangleCount: Math.floor(indexCount / 3),
      bboxMin,
      bboxMax,
    });
  }

  return groups;
}

export async function fetchLmap(url: string): Promise<ParsedLayerGroup[]> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${url}: ${resp.status}`);
  }
  const buf = await resp.arrayBuffer();
  return parseLmapBuffer(buf);
}
