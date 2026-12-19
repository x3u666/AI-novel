import {
  CatmullRomCurve3, Color, DoubleSide, Float32BufferAttribute, Group,
  IcosahedronGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, Shape,
  ShapeGeometry, SphereGeometry, TubeGeometry, Vector3, type BufferGeometry, type Material,
} from 'three';
import type { FlyPose } from './motion';

type Point = [number, number, number];

function group(parent: Group, ...position: Point) {
  const part = new Group();
  part.position.set(...position);
  parent.add(part);
  return part;
}

function stroke(parent: Group, material: Material, radius: number, ...points: Point[]) {
  const curve = new CatmullRomCurve3(points.map(p => new Vector3(...p)));
  const tube = new TubeGeometry(curve, points.length * 5, radius, 6);
  parent.add(new Mesh(tube, material));
}

// A smooth silhouette with tiny, individually tinted facets under the gloss.
function compoundEye() {
  const geometry = new IcosahedronGeometry(1, 9);
  const position = geometry.getAttribute('position');
  const colors: number[] = [];
  for (let i = 0; i < position.count; i += 3) {
    const tint = new Color('#ff4a19').lerp(new Color('#920023'), (position.getY(i) + 1) / 2);
    tint.multiplyScalar(0.85 + 0.15 * Math.cos(i * 7.3));
    for (let j = 0; j < 3; j++) colors.push(tint.r, tint.g, tint.b);
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}

function makeWing(side: Group) {
  const wing = group(side, 0.32, -0.22, -0.3);
  const outline = new Shape();
  outline.moveTo(0, 0);
  outline.bezierCurveTo(0.46, 0.32, 1.55, 0.62, 2.04, 0.27);
  outline.bezierCurveTo(2.42, -0.03, 1.95, -0.57, 1.22, -0.39);
  outline.bezierCurveTo(0.68, -0.26, 0.32, -0.15, 0, 0);
  const membrane = new ShapeGeometry(outline);
  const points = membrane.getAttribute('position');
  const colors: number[] = [];
  for (let i = 0; i < points.count; i++) {
    const tint = new Color('#80c1e0').lerp(new Color('#fff3cd'), points.getY(i) + 0.45);
    colors.push(tint.r, tint.g, tint.b);
  }
  membrane.setAttribute('color', new Float32BufferAttribute(colors, 3));
  wing.add(new Mesh(membrane, new MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.63, side: DoubleSide, depthWrite: false,
  })));
  const vein = new MeshBasicMaterial({ color: '#fff2d3', transparent: true, opacity: 0.68 });
  const edge = outline.getPoints(8).map<Point>(p => [p.x, p.y, 0.01]);
  stroke(wing, vein, 0.015, ...edge);
  stroke(wing, vein, 0.011, [0, 0, 0], [1, 0.16, 0], [1.73, 0.24, 0], [2.05, 0.26, 0]);
  stroke(wing, vein, 0.009, [0, 0, 0], [1.16, -0.06, 0], [1.56, -0.04, 0], [2.14, 0.03, 0]);
  stroke(wing, vein, 0.009, [1.34, 0.21, 0], [1.46, -0.04, 0], [1.8, -0.34, 0]);
  stroke(wing, vein, 0.009, [1.13, -0.06, 0], [1.26, -0.39, 0]);
  return wing;
}

export function createFly() {
  const root = new Group();
  const head = group(root, 0, 0.27, 0.31);
  const sphere = new SphereGeometry(1, 24, 16);
  const facets = compoundEye();
  const shell = (color: string, roughness = 0.55) => new MeshStandardMaterial({ color, roughness });
  const cocoa = shell('#552832');
  const caramel = shell('#b65a26');
  const honey = shell('#ffa635');
  const peach = shell('#ffcb72');
  const blush = shell('#ff7950');
  const iris = new MeshStandardMaterial({ vertexColors: true, roughness: 0.28 });
  const pupil = shell('#210e21', 0.32);
  const glint = new MeshBasicMaterial({ color: '#fffbed' });

  function oval(parent: Group, material: Material, position: Point, size: Point, geometry: BufferGeometry = sphere) {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.scale.set(...size);
    parent.add(mesh);
    return mesh;
  }

  // Thorax and tapering abdominal plates.
  oval(root, cocoa, [0, -0.66, -0.36], [0.41, 0.64, 0.44]);
  oval(root, honey, [0, -1.02, -0.28], [0.31, 0.17, 0.33]);
  oval(root, honey, [0, -0.75, -0.28], [0.41, 0.19, 0.42]);
  oval(root, caramel, [0, -0.39, 0], [0.5, 0.48, 0.54]);
  oval(root, peach, [0, -0.42, 0.32], [0.35, 0.34, 0.23]);
  oval(head, honey, [0, 0, 0], [0.86, 0.73, 0.65]);
  oval(head, peach, [0, -0.22, 0.35], [0.58, 0.42, 0.33]);
  const mouth = group(head, 0, -0.36, 0.669);
  stroke(mouth, cocoa, 0.021, [-0.11, 0.035, -0.01], [0, 0, 0], [0.11, 0.035, -0.01]);

  function makeSide(sign: number) {
    const side = group(root, 0, 0, 0);
    const face = group(head, 0, 0, 0);
    side.scale.x = face.scale.x = sign;
    const eye = group(face, 0.52, 0.04, 0.305);
    eye.rotation.z = 0.13;
    oval(eye, cocoa, [0.015, 0, -0.056], [0.5, 0.61, 0.43]);
    oval(eye, iris, [0, 0, 0], [0.49, 0.59, 0.45], facets);
    const gaze = group(eye, -0.094, 0, 0.38);
    oval(gaze, pupil, [0, 0, 0], [0.27, 0.365, 0.137]);
    oval(gaze, glint, [-sign * 0.081, 0.15, 0.112], [0.084, 0.1, 0.042]);
    oval(gaze, glint, [sign * 0.075, -0.095, 0.13], [0.036, 0.041, 0.014]);
    oval(face, blush, [0.287, -0.391, 0.594], [0.091, 0.046, 0.038]);

    const feeler = group(face, 0.18, 0.62, 0.12);
    stroke(feeler, cocoa, 0.032, [0, 0, 0], [0.095, 0.29, -0.02], [0.38, 0.45, 0]);
    oval(feeler, caramel, [0.39, 0.45, 0], [0.117, 0.082, 0.085]).rotation.z = 0.36;
    stroke(feeler, honey, 0.014, [0.42, 0.45, 0], [0.58, 0.53, 0], [0.68, 0.64, -0.035]);
    stroke(feeler, honey, 0.012, [0.55, 0.51, 0], [0.59, 0.63, 0]);

    // Middle and hind legs spread behind the two mobile forelegs.
    for (const [knee, foot, z] of [[1.03, 1.34, 0], [0.76, 0.86, -0.38]]) {
      const y = z === 0 ? -0.86 : -1.29;
      stroke(side, caramel, 0.046, [0.32, -0.42, z], [knee, y + 0.5, z], [foot, y, z + 0.13]);
      oval(side, cocoa, [foot, y, z + 0.13], [0.078, 0.143, 0.095]).rotation.z = 0.58;
    }
    const arm = group(side, 0.32, -0.38, 0.31);
    stroke(arm, cocoa, 0.068, [0, 0, 0], [0.196, -0.29, 0.33], [-0.18, -0.36, 0.57]);
    oval(arm, caramel, [-0.18, -0.36, 0.57], [0.103, 0.18, 0.117]).rotation.z = -0.45;
    return { wing: makeWing(side), feeler, arm, gaze };
  }

  const sides = [makeSide(-1), makeSide(1)];
  function dispose() {
    const materials = new Set<Material>();
    const geometries = new Set<BufferGeometry>();
    root.traverse(part => {
      if (!(part instanceof Mesh)) return;
      materials.add(part.material);
      geometries.add(part.geometry);
    });
    materials.forEach(m => m.dispose());
    geometries.forEach(g => g.dispose());
  }
  function pose(p: FlyPose) {
    root.position.set(p.x, p.y, p.z);
    root.rotation.y = p.turn * 0.35;
    head.rotation.set(p.nod, p.turn * 0.65, p.tilt);
    mouth.scale.y = p.smile;
    sides.forEach(({ wing, arm, feeler, gaze }, i) => {
      const sign = i ? 1 : -1;
      wing.rotation.set(0, p.sweep, p.wing, 'ZYX');
      feeler.rotation.z = p.feeler + sign * p.twitch;
      arm.rotation.set(sign * p.rub, 0, p.reach);
      gaze.scale.set(p.pupil, p.pupil, 1);
      gaze.position.x = -0.094 + sign * p.turn * 0.085;
    });
  }
  return { root, pose, dispose };
}
