'use client';

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { memo, useEffect, useMemo, useState } from 'react';
import { NoToneMapping } from 'three';
import type { HeroMood } from '@/lib/narrator-mode';
import { createMotion } from './motion';
import { createFly } from './model';

function Fly({ mood, reduced }: { mood: HeroMood; reduced: boolean }) {
  const fly = useMemo(() => createFly(), []);
  const [advance] = useState(() => createMotion(mood));
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => fly.dispose, [fly]);
  useEffect(() => { invalidate(); }, [invalidate, reduced, mood]);

  useFrame((_, delta) => {
    fly.pose(advance(mood, delta, reduced));
  });
  return <primitive object={fly.root} />;
}

export default memo(function FlyPortrait({ mood }: { mood: HeroMood }) {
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
        camera={{ position: [0, 0.15, 8], fov: 29 }}>
        <hemisphereLight args={['#fff5fb', '#ffbc99', 1.5]} />
        <directionalLight position={[-4, 6, 4]} intensity={2.2} color="#fff4e0" />
        <directionalLight position={[3, 3, -3]} intensity={3.5} color="#ffe097" />
        <Fly mood={mood} reduced={reduced} />
      </Canvas>
    </div>
  );
});
