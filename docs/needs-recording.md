# Needs recording

Things the game decides at runtime (native code or values not in the dump), so they can't be
read from the files. Record them in one session with the VODKA diag build (F8 pass recorder,
see `scripts/vodka-run*.ps1`), then build from the recording. Everything else stays sourced
from the game files.

| # | Feature | What the files give | What's missing | What to record |
|---|---------|---------------------|----------------|----------------|
| 1 | Map cursor movement | `map_cursor` prefab: crosshair `MAP_CROSSHAIR_TEXTURE`, 256 units on a 3840×2160 canvas (viewbox stretch default UNIFORM), shown in 2D when no blip is hovered. `uiMapCursorBehavior` (exe 0xdf6fdf71): starts at 1920,1080; BoundsLeft/Right 0.2/0.7 (data), Top/Bottom 0.25/0.75 (exe defaults); PanSpeed 0.7. | How the cursor moves inside the bounds and pans the map; any easing or snapping to blips. No animation fields exist. | Stick moves from the centre to each edge and past it; slow pass over a blip. Want ScreenPositionX/Y per frame plus the map camera. |
| 2 | Hover cursor (2D) | Cursor type `kHandFinger` / `kHandFingerDimmed`. | The hand texture (not found in the UI texture pack by any style). | One frame with the hand over a blip, to get the texture draw and its size. |
| 3 | Distance tag ("1.16 mi" under the hovered blip) | None in the UI prefabs (`GPS_DISTANCE` is a minimap style). | Font, size, colour, position, units rule (mi/ft/km). | Hover a near blip and a far one, in miles and in metric. |
| 4 | Blip scale ramp | Blip style component `3b62c448`: e.g. stores 0.7→1.0 between 20 and 85. Base scale `bc99cbff` (0.9 for stores) is applied. | What drives the ramp (zoom %? distance?) and which of the five per-map override slots in `bc99cbff` is the pause map. | One blip at several zoom levels (min, 20%, 50%, 85%, max), in 2D and 3D. Want the blip quad size per frame. |
| 5 | Map label dim variant | Each label category has two styles: bright (`78807d00`, used) and dimmed grey (`250eb718`). | When the game uses the dim one (outside the hovered county? 3D? not discovered?). | Pan across a county border with labels in view; 2D and 3D. |
| 6 | Map label case and alignment | Text style field `551c3ae3` = 2 on all labels (0 on left-aligned menu text): probably alignment. | Whether label text is uppercased; the stroke's exact width rule. | A close frame of a county and a district label. |
| 7 | Label/icon screen scale | Blip size = screen height / BlipSizeRatioHD 40 × Size/64 × style scale; label PointSize in 2160-high units. Both are my reading of the data. | Confirmation of both rules and when BlipSizeRatio 64 (non-HD) applies. | Any frame with blips and labels at a known output resolution. |
| 8 | Hover card fade | `hud/animations/fade_in` / `fade_out` named in the screen. | Which animation file, its timing and curve. | Hover on and off a blip. |
| 9 | Dot (pip) size | Pip sprite `blip_store_pip` Size 64, no scale of its own in table a89be9b0; drawn at the blip size. | In the reference screenshots the dots look about half that, so some scale applies (the ramp? a pip-only scale?). | Zoomed-out frame with dots and one icon blip. |
| 10 | Label overlap and fade | Per-label zoom band (11f6827d), now applied. | How the game fades labels at band edges and hides overlapping ones (the app's fade and overlap test are its own). | Slow zoom out across a band edge where labels collide. |
| 11 | Hovered area outline | Region polygons from game shapes (`map_regions_20_counties` .. `map_regions_90_subneighborhoods`); in the reference the outline follows the hovered neighbourhood (`map_regions_50_neighborhoods`, Ocean Beach). | Line colour, width, fade, and which region level is outlined at each zoom. Not in the UI files, the style sheet, the minimap config or the shader cache; the map view has an unnamed colour field (`65d36f2a`) that may be it. | Hover across several areas at three zoom levels (state view, city view, street view), 2D and 3D. |


## Resolved from the F6 captures (work/vodka/capture-ui, 9 captures x 3 frames, 1080p output, map drawn at 3840x2160)

- **Game resolution**: the game outputs 1920x1080 and draws the map with its labels and blips into a 3840x2160 target, so the 2160-line UI units apply directly.
- **Zoom scale (7, 10)**: m/px measured between labels in 4 captures (5.70, 3.67, 1.92, 1.55 at 1080) against the label bands shown: the bands read as `0.21 / (m per px)`. All captured scales are 1.55 x 1.243^n, so the game zooms in steps of x1.243 (`src/engine/gameZoom.ts`). The blip dot/icon bands agree.
- **Area outline (11)**: 3 px white core with a 7 px glow each side (alpha 0.37 -> 0.09 linear, then nothing), at 2160 lines. Level follows the label bands: counties (0.01-0.045), cities/towns `map_regions_40` (-0.1), neighbourhoods `map_regions_50` (0.1-0.2), none closer. The hovered area's label is drawn 1.1x (others at their point size).
- **Label case (6)**: county and state names are drawn in capitals; city, district and smaller as written. No style field differs, the fonts have lowercase, so this comes from the label element.
- **Dot size (9)**: 20 px of the pip's 46 at 2160 lines for every style: the pip at half the unscaled blip size.
- **Badge (7)**: blips with a badge use `blip_location_bg_tail` (Size 128, so 2x the blip size; pin tail), not `blip_location_bg`. Body 45 px wide at 2160 for stores (scale 0.9), as the formula gives.
- **Still open**: 1 (cursor motion), 2, 3, 4 (the ramp: icon size didn't change between the captured zooms), 5, 8, and the dot->icon and outline fades (a capture is 3 frames; transitions need longer runs).

## GUI parity pass against the F6 captures (pause menu chrome)

What each element in the captures comes from, and what's built:

| Element | Defined in | Status |
|---------|-----------|--------|
| Header bar + tabs (JASON & LUCIA / MAP / BRIEF / PROGRESS) | `SCRN_Main` (data.rpf@11ed2000) > `SFZ_Tabs` > `VB_TopCenter`; styles `HEADER_TAB_*`, `DIVIDER_THEME_GRADIENT_CENTRAL`; text keys `PLYRM_TAB_*` | Built (`src/components/HeaderTabs.tsx`). Glyph widths match the capture within 4 units. |
| Header residuals | not in the UI data | Capture has ~15 more units between tabs (ink gaps 96/97/97 vs 82) and the active underline ~19 lower (141-144 vs 122-125). The card text shows no such padding, so it isn't a general text gutter; likely the tab item control and the input-icon row height. |
| Tab keycaps (Tab / Q) | `ICON_Left` / `ICON_right`, `~INPUT_FRONTEND_LB~` / `RB` | Not drawn: input icons are rendered by game code; glyph textures and size not found. |
| Capitals | none (fonts have lowercase, no style field) | Tabs, card title, county labels and the prompt list are drawn in capitals in the captures; applied to tabs and the card title. |
| Clock (10:48 pm) | `SFZ_Tabs` > `VB_TopLeft` > `PAN_TopLeft` (left 64) > `PRE_Clock` (top 64), style `OVERLAY_CLOCK` | Built (`src/components/OverlayClock.tsx`). The game shows game time; with none here it shows local time in the game's format. |
| Cash ($18,083 / $2,666) | `map_scripted_overlay` (11ed8000) > `STACK_Cash_Counters_Container` | Not built: player state; the counter text is a Scaleform object (`OBJ_CashBankedCounter`). |
| Prompt list (RECENTER / 2D VIEW / ADD MARKER / SET DESTINATION / EXIT) | entries are `notification_input_prompt` (`PROMPT_STRIP_ENTRY` 104 high, label + `PROMPT_ACTION_ICON`); labels from the text table by hash; the strip itself is laid out by game code | Built (`src/components/PromptStrip.tsx`) with the PC build's keys (Ctrl, C, Space, Shift) as the app's shortcuts. Strip placement measured from F6 frame 4296 (keycaps land on its pixels). Label font: the capture matches `BUTTON_PROMPT_TEXT_NEUTRAL_DISABLED`'s spec (condensed heavy 52) for enabled and disabled; `_ENABLED`'s default variant is machine_pro 64, which does not. Keycap glyph font is a stand-in (no texture found). Left out: EXIT (nothing to exit); the ADD MARKER disabled rule (greyed in both captures, condition unknown). |
| Filter rail (left icons + E) | map index `SP_Filter_Toolbar` > `map_scripted/controls/filter_toolbar_item` (148 x 96); highlight styles from the conversions `map+filter_toolbar_highlight` / `_icon_highlight` (PSO 1c330000); icons `blip_index_*` | Built (`src/components/FilterRail.tsx`); item boxes land on the capture's pixels. The item list and order are script data (`UiMapDataProvider._tabs`), taken from the captures. Not drawn (script state): mission-type bands, "new" diamonds, the E focus prompt; conversion state `c97b06e0` is unused (not seen in the captures). |
| Card info rows (FEATURES / SECURITY / TAKE VALUE) and prompt (F INVITE JASON) | `SP_Info_Additional` (info_items/*), `SP_Tooltip_Action_Prompt` | Not built: values come from script. |
| Card title | full store name, e.g. `Richardson Jewelry & Diamonds` (6a9ef610, paired with the description) | Fixed: the link lives in compiled script code, not data. Scripts are the 745 resources of `pack/story000/story000_script.rpf` that only its table of contents lists (`sixng toc-extract`); each has a table of the text labels it uses. A named interior now takes the one full name that extends its name, has a description, and is used by the map menu script (the one using event channel `MAP_MENU`). 15 stores renamed, 15 more descriptions. Rejected by the script check: Shrimp and Save Shifter (a van), Ajax Gym / Lawton Theater. To check: Emilio's Auto Center (a gas station blip) becomes its `Food Store`, the only one of its names the map script uses. |
| Distance tag (1.39 mi) | not `map_scripted_cursor_tag` (that is the single-line name label) | Still open (3). |

- Text markup `~b~` (62 POI descriptions, e.g. Pawn City "~b~cards~b~"): a toggle into the style
  font's bold pair from the font map (`gta_art_deco_regular` -> `gta_art_deco_bold`), same colour.
  Confirmed by F6 runs 4296-4298 (Pay 'n' Spray card: "lower **recognition**", both #e6e6e6).
  The same card draws `~BLIP_STYLE_*~` tags as inline blip icons; no POI description we show
  uses one yet, so that isn't built.

### Tooltip card info row and footer (F6 run 3243, Rideout Customs; run 4296, Pay 'n' Spray)

Layout is known (`map_scripted/controls/tooltip_card.xml`): the info row is an `info_additional`
item in `SP_Additional_Items` (64u icon + `MENU_TEXT_NEUTRAL_ENABLED` text); the footer is an
`info_label_banner` item in `SP_Info_Labels` (label left, value right,
`TOOLTIP_INFO_ITEM_TEXT_NEUTRAL_ENABLED`, 3u `DIVIDER_LIGHT` under it). Strings found:
`c03bf001` "~BLIP_STYLE_STORE_OFFER~ Ultimate Edition exclusive", `8262ce43` "~1b~ No vehicle to
sell", `be29273d` "Specialty", and the specialty values (Donks, Lowriders, Tuner, Barber, ...),
which are all in script `002a66000.rsc`'s label table.

**Not built: no store-to-row link was found in data.** Searched for the label hashes (and Rideout's
name, description and interior key) in: every script's label table, the exe, the PSOs of data.rpf,
script.rpf, packs.rpf and pack/story000/story000.rpf (all 5348 indexed now), and the TOC-only files.
Only the specialty script lists the specialty values; `Specialty` itself and the info-row strings
appear nowhere, and the specialty script has no per-store records (no store name, interior key or
position). Which store gets which row is decided in script code, so the next step would be decoding
the script bytecode of `002a66000.rsc` and the map menu script.

Script bytecode attempt (2026-12-12). The `.rsc` scripts are resources with pointers based at
0x50000000. The header gives: code at +0xe8 (from 0x180, length at +0xbc), the native count at
+0xb8, and two 8-byte tables at +0xa8/+0xb0 holding the native ids. The code is encoded: all 256
byte values are used, there is no fixed XOR period, and every script starts `37 ab ..`. The native
ids are encoded per script: none are shared between scripts, none appear in the exe, and GTA V's
rotate-by-(code size + index) and XOR/add with the second table were tried and failed. The exe's
code is decrypted, and capstone can disassemble it. There are no VM strings, and 268 large
switches were found. Next step: find the interpreter in the exe and recover the opcode and native
decoding from it.

VM search in the exe (2026-12-12; helpers in work/re/, run with Python, capstone + pefile):
- Ruled out:
  - A 256-byte opcode permutation table. The .rdata ones are crypto S-boxes, and none decodes
    the code to bytecode-like output.
  - The 0x144e80070 byte switch (96 cases). It is a vector math graph interpreter.
  - The 256-entry pointer tables. They are C++ vtables.
  - The header constants 0xeadbce67 and 0x5936cab2. They are not in the exe.
  - Indirect jumps through 292- and 139-entry tables (0x14321c920, 0x141672a70). They are
    `table[idx](arg)` thunks.
  - 63 functions touch header offsets +0xa8/+0xb0/+0xb8/+0xe8, too many to pick from.
- Byte stats of the code: tokens are byte-aligned and multi-byte (`94 a7 b6` x8437,
  `a7 b6` x14788). Short functions read `37 ab xx … 8d e6`, which looks like ENTER … LEAVE.
  There are 3947 `37 ab` starts.
- Still open: find the interpreter, e.g. from the script thread's update path or the native
  invoker. A runtime trace would settle it but needs a running game.
- Round 2 (static): the native table at +0xa8 is exactly count*8 bytes and ends where the +0xb0
  table starts. +0xb0 is a different table, not a key: XOR/sub against it decodes nothing. No
  per-script constant XOR or offset key relates two scripts' native ids.
  - The exe's static-initializer list is at 0x14678f688 (1114 entries). Its largest initializers
    (0x145e15980, 0x142ab3d70, 0x145c287e0) build objects and vtables; none registers natives.
  - 3336 functions start like RAGE native handlers (read args from [rcx+0x10]). Code almost never
    takes their address. Their pointers in .rdata are 96-byte vtables, not a native table.
  - So the native registry and the interpreter are not reachable through code xrefs, and the
    handlers are probably registered through obfuscated or encrypted data.
