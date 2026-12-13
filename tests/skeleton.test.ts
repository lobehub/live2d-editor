import { describe, expect, it } from 'vitest';
import { applySkeleton, autoSkin, boneEnds, poseKey, skinMatrices, skinVertices, type Skeleton } from '../src/core/skeleton.ts';
import type { Bone, RigPart } from '../src/core/types.ts';

// an upper arm from (100,100) pointing right 100 px, and a forearm from its tip, 100 px more
const upper: Bone = { id: 'upper', name: 'Upper', parent: null, x: 100, y: 100, angle: 0, length: 100 };
const fore: Bone = { id: 'fore', name: 'Fore', parent: 'upper', x: 200, y: 100, angle: 0, length: 100 };

describe('skeleton', () => {
  it('leaves everything where it is at rest', () => {
    const m = skinMatrices([upper, fore], {});
    for (const id of ['upper', 'fore']) for (const [i, x] of m.get(id)!.entries()) expect(x).toBeCloseTo([1, 0, 0, 1, 0, 0][i]);
  });

  it('rotates a bone about its joint and carries its children', () => {
    const ends = boneEnds([upper, fore], { [poseKey('upper', 'rot')]: 90 });
    expect(ends.get('upper')!.tail[0]).toBeCloseTo(100);
    expect(ends.get('upper')!.tail[1]).toBeCloseTo(200);
    // the forearm's joint rides on the upper arm's tip, and it points down too
    expect(ends.get('fore')!.head[1]).toBeCloseTo(200);
    expect(ends.get('fore')!.tail[1]).toBeCloseTo(300);
    // its own rotation adds to the parent's
    const bent = boneEnds([upper, fore], { [poseKey('upper', 'rot')]: 90, [poseKey('fore', 'rot')]: -90 });
    expect(bent.get('fore')!.tail[0]).toBeCloseTo(200);
    expect(bent.get('fore')!.tail[1]).toBeCloseTo(200);
  });

  it('moves a bone by an offset in its parent space', () => {
    const e = boneEnds([upper], { [poseKey('upper', 'x')]: 10, [poseKey('upper', 'y')]: -5 });
    expect(e.get('upper')!.head).toEqual([110, 95]);
  });

  it('skins vertices by weight', () => {
    const part = { skin: { bones: ['upper', 'fore'], weights: [1, 0, 0, 1, 0.5, 0.5] } } as unknown as RigPart;
    const v = new Float32Array([150, 100, 250, 100, 200, 100]);
    skinVertices(part, skinMatrices([upper, fore], { [poseKey('upper', 'rot')]: 90 }), v);
    // follows the upper arm: (150,100) turns about (100,100) to (100,150)
    expect(v[0]).toBeCloseTo(100); expect(v[1]).toBeCloseTo(150);
    // follows the forearm, which rides on the upper arm: (250,100) is 50 px along it, now below its joint (100,200)
    expect(v[2]).toBeCloseTo(100); expect(v[3]).toBeCloseTo(250);
    // half and half
    expect(v[4]).toBeCloseTo(100); expect(v[5]).toBeCloseTo(200);
  });

  it('weights vertices by distance and keeps the weights summing to one', () => {
    const verts = [110, 100, 290, 100, 200, 100];
    const s = autoSkin(verts, [upper, fore], { maxBones: 2 })!;
    expect(s.bones).toEqual(['upper', 'fore']);
    for (let vi = 0; vi < 3; vi++) expect(s.weights[vi * 2] + s.weights[vi * 2 + 1]).toBeCloseTo(1);
    expect(s.weights[0]).toBeGreaterThan(0.9); // beside the upper arm
    expect(s.weights[3]).toBeGreaterThan(0.9); // beside the forearm
    expect(autoSkin([5000, 5000], [upper], { reach: 50 })).toBeNull();
  });

  it('puts a skeleton on a rig, dropping weights that do not fit the mesh', () => {
    const rig = { parts: [{ id: 'a', mesh: { vertices: [0, 0, 1, 1] } }, { id: 'b', mesh: { vertices: [0, 0] } }] } as never as Parameters<typeof applySkeleton>[0];
    const sk: Skeleton = { bones: [upper], skins: { a: { bones: ['upper'], weights: [1, 1] }, b: { bones: ['upper'], weights: [1, 1, 1] } } };
    applySkeleton(rig, sk);
    expect(rig.bones).toHaveLength(1);
    expect(rig.parts[0].skin).toBeDefined();
    expect(rig.parts[1].skin).toBeUndefined();
    applySkeleton(rig, null);
    expect(rig.bones).toBeUndefined();
  });
});

import { withSkeleton } from '../src/ui/model.ts';
describe('withSkeleton', () => {
  it('ignores junk and keeps valid bones', () => {
    const m = { rig: { parts: [], canvas: { width: 1, height: 1 } } } as never;
    expect(withSkeleton(m, { bones: [{ id: 1 }] }).skeleton).toBeUndefined();
    const ok = withSkeleton(m, { bones: [{ id: 'a', name: 'A', parent: null, x: 0, y: 0, angle: 0, length: 10 }], skins: {} });
    expect(ok.skeleton?.bones.length).toBe(1);
  });
});
