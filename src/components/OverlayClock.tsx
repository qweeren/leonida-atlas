import React, { useEffect, useState } from 'react';
import { loadStyles, text, type Styles } from './uiStyle';

/**
 * Pause menu clock: SFZ_Tabs > VB_TopLeft > PAN_TopLeft (left 64) > PRE_Clock (top 64) > TXT_Time,
 * style OVERLAY_CLOCK, on the 3840 x 2160 canvas. The game shows the in-game time ("10:48 pm" in
 * the F6 captures); there is no game time here, so it shows the local time in the same format.
 */
export const OverlayClock: React.FC = () => {
  const [styles, setStyles] = useState<Styles | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [u, setU] = useState(() => Math.min(window.innerWidth / 3840, window.innerHeight / 2160));
  useEffect(() => {
    loadStyles().then(setStyles);
    const t = setInterval(() => setNow(new Date()), 5000);
    const on = () => setU(Math.min(window.innerWidth / 3840, window.innerHeight / 2160));
    window.addEventListener('resize', on);
    return () => {
      clearInterval(t);
      window.removeEventListener('resize', on);
    };
  }, []);
  if (!styles?.OVERLAY_CLOCK) return null;
  const st = styles.OVERLAY_CLOCK;
  const h = now.getHours();
  const time = `${h % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
  return (
    <div
      style={{
        position: 'fixed',
        left: 64 * u,
        top: 64 * u,
        zIndex: 31,
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
        ...text(st, u),
      }}
    >
      {time}
    </div>
  );
};
