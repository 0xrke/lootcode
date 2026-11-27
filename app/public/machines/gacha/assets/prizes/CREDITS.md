# Prize assets — «Капсульные зверята»

12 original collectible mini figures (no existing IP, characters or brands), generated for this project.

| id | name | rarity |
|---|---|---|
| toast-bunny | Тостозайка | common |
| cloud-sheep | Тучка-овечка | common |
| mochi-cat | Моти-кот | common |
| sprout-frog | Лягушонок-росток | common |
| acorn-hedgehog | Ёжик-жёлудь | common |
| astro-hamster | Хомонавт | rare |
| rain-duck | Утёнок-дождевик | rare |
| sushi-seal | Тюлень-суши | rare |
| boba-panda | Бабл-панда | rare |
| nebula-fox | Небула-лис | epic |
| thunder-axolotl | Грозовой аксолотль | epic |
| star-dragon | Звёздный дракончик | legendary |

## Pipeline (reproducible — scripts in `scripts/assets/`)

1. **Concept images** — `gen_images.py` → OpenAI `openai/gpt-image-2` on Replicate (quality medium, 1024×1024, PNG).
   One prompt template for the whole series (`catalog.json → promptTemplate`), with a per-figure `subject`.
2. **Cut-outs** — `cutout.py` → `851-labs/background-remover` on Replicate (soft alpha matte).
3. **Image → 3D** — `img2model.py --model rodin` → **Hyper3D Rodin Gen-2** (`hyper3d/rodin` on Replicate):
   tier Gen-2, material PBR (base colour + normal + metallic-roughness), quality high, mesh_mode Raw, GLB.
   Input = the concept image + a short text prompt (`cute collectible vinyl toy figure, <subject>`).
   Chosen after a side-by-side test on `toast-bunny` against TRELLIS.2 (`fishwowater/trellis2`, 1024 cascade):
   Rodin kept the concept's surface detail (toast grain, butter drip, eye highlights) much more faithfully.
   Tencent Hunyuan3D 3.1 (`tencent/hunyuan-3d-3.1`) was also tried but failed twice with a provider-side
   `ResourceInsufficient` error.
4. **Optimisation** — `build.mjs` (glTF-Transform 4 + meshoptimizer + sharp): flatten/join/weld, transforms baked
   into vertices (upright +Y, facing +Z, base at y = 0, centred on x/z, unit height), simplification to ≤ 80k
   triangles where needed, WebP textures ≤ 1024 px, `EXT_meshopt_compression`.
   UI images: cut-out trimmed and centred, `<id>.webp` 768 px and `<id>-thumb.webp` 256 px, transparent.
   Size ladder (until ≤ 2.5 MB): 80k tris → meshopt 'high' filters → 60k → 45k → normal/metal-rough maps at 512 px.
   Designs without metal parts get `metallicFactor = 0` (catalog `material.metalness`), because the generator
   occasionally marks glossy plastic (e.g. the mochi leaf) as metal. Epic/legendary keep the generator's metal maps.

## Rebuild

```
python3 scripts/assets/gen_images.py [id ...]              # concept PNGs → scripts/assets/.cache/images/
python3 scripts/assets/cutout.py [id ...]                  # RGBA cut-outs → .cache/cutouts/
python3 scripts/assets/img2model.py --model rodin --jobs 2 --attempts 4 id ...   # raw GLBs → .cache/models/rodin/
node scripts/assets/build.mjs [--only id,id]               # → public/assets/prizes/ + manifest.json
open http://localhost:5173/dev/assets.html                 # contact sheet  (?models=a.glb,b.glb&views=4 to inspect)
```
Rodin on Replicate rejects bursts: run at most 2 jobs in parallel (its upstream returns empty responses otherwise;
`img2model.py` backs off and retries that specific error).

## Prompt template

```
A single cute collectible vinyl mini figure: {subject}. Designer art toy from the same capsule-toy series: chubby proportions with an oversized head, smooth glossy toy plastic with crisp sculpted shapes and neat painted details, simple friendly face with small glossy eyes. Full body, standing, front-facing with a slight 3/4 turn, centred in the frame with generous empty margin on all sides, the whole figure visible including the feet. Plain seamless light-grey studio background, soft even diffuse lighting, only a faint soft contact shadow. Product photography, sharp focus, true colours. No text, no letters, no logo, no base, no stand, no packaging.
```

Per-figure subjects are in `scripts/assets/catalog.json`.

## Licence notes

Generated outputs; created for this project. Check the current terms of the generator models (OpenAI image
outputs; the 3D model's licence on its Replicate page) before commercial use.
