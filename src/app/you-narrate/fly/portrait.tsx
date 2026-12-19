'use client';

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { NoToneMapping } from 'three';
import { createFly } from './model';

function Fly({ reduced }: { reduced: boolean }) {
  const fly = useMemo(() => createFly(), []);
  const time = useRef(0);
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => fly.dispose, [fly]);
  useEffect(() => { invalidate(); }, [invalidate, reduced]);

  useFrame((_, delta) => {
    if (!reduced) time.current += Math.min(delta, 0.1);
    const t = reduced ? 0 : time.current;
    fly.pose(t);
  });
  return <primitive object={fly.root} />;
}

export default memo(function FlyPortrait() {
  const [reduced, setReduced] = useState(true);
  const [supported] = useState(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  });
  const [lost, setLost] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  const poster = <img className="h-full w-full object-contain" src="/story-fly.webp" alt="" />;
  if (!supported) return poster;
  return (
    <div className="relative h-full">
      {lost && <div className="absolute inset-0">{poster}</div>}
      <Canvas frameloop={reduced || lost ? 'demand' : 'always'} dpr={[1, 2]}
        style={{ pointerEvents: 'none' }}
        gl={{ alpha: true, antialias: true, toneMapping: NoToneMapping }}
        onCreated={({ gl, invalidate }) => {
          gl.domElement.addEventListener('webglcontextlost', () => setLost(true));
          gl.domElement.addEventListener('webglcontextrestored', () => {
            setLost(false);
            invalidate();
          });
        }}
        camera={{ position: [0, 0.13, 8], fov: 26.5 }}>
        <hemisphereLight args={['#fff5fb', '#ffbc99', 1.5]} />
        <directionalLight position={[-4, 6, 4]} intensity={2.2} color="#fff4e0" />
        <directionalLight position={[3, 3, -3]} intensity={3.5} color="#ffe097" />
        <Fly reduced={reduced} />
      </Canvas>
    </div>
  );
});
