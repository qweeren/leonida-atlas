import React, { useEffect, useRef } from 'react';
import { HeaderTabs } from './HeaderTabs';
import { OverlayClock } from './OverlayClock';
import { PromptStrip, type MapPrompt } from './PromptStrip';

interface HUDProps {
  hoveredPoi: unknown;
  perspective3D: boolean;
  prompts: MapPrompt[];
}

/** The pause map's screen-space UI: cursor, header (with clock) and the prompt strip. */
export const HUD: React.FC<HUDProps> = ({ hoveredPoi, perspective3D, prompts }) => {
  const crosshairRef = useRef<HTMLImageElement | null>(null);
  const cursorUnit = Math.min(window.innerWidth / 3840, window.innerHeight / 2160);

  // The crosshair follows the mouse without React re-renders.
  useEffect(() => {
    if (perspective3D) return;
    const onMove = (e: PointerEvent) => {
      const el = crosshairRef.current;
      if (el) el.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [perspective3D]);

  return (
    <>
      {/* Map cursor (map_scripted/controls/map_cursor): IMG_MapCrosshair, style MAP_CROSSHAIR_TEXTURE,
          256 units on a 3840 x 2160 canvas, centred on the cursor. Shown only in 2D (CursorIs3d,
          inverted) and when no blip is hovered (ItemHovered == false). */}
      {!perspective3D && !hoveredPoi && (
        <img
          ref={crosshairRef}
          src="/data/ui/MAP_CROSSHAIR_TEXTURE.png"
          alt=""
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: 256 * cursorUnit,
            height: 256 * cursorUnit,
            marginLeft: -128 * cursorUnit,
            marginTop: -128 * cursorUnit,
            pointerEvents: 'none',
            zIndex: 22,
            willChange: 'transform',
          }}
        />
      )}

      {/* Pause menu header and its clock (SFZ_Tabs). */}
      <HeaderTabs />
      <OverlayClock />

      <PromptStrip prompts={prompts} />
    </>
  );
};
