# Poly Haven Assets & Licenses

Todos los recursos en `public/assets/` proceden de la API oficial de [Poly Haven](https://polyhaven.com/) y se distribuyen bajo licencia **CC0 1.0 Universal (Public Domain Dedication)**.

- Licencia oficial Poly Haven: <https://polyhaven.com/license> (`CC0 1.0 Universal`)
- Script reproducible: [`scripts/fetch_polyhaven.mjs`](../../scripts/fetch_polyhaven.mjs)

| Archivo | Tipo | ID Polyhaven | Autor(es) | URL | Licencia | Resolución final | Triángulos | Peso (KB) |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| `public/assets/hdri/morning_cafe_1k.hdr` | HDRI | `photo_studio_loft_hall` | Sergej Majboroda | https://polyhaven.com/a/photo_studio_loft_hall | CC0 1.0 Universal | 1024x512 (1k equirectangular HDR) | - | 1601.8 |
| `public/assets/textures/oak/diffuse.jpg` | Texture (oak/diffuse.jpg) | `oak_veneer_01` | Jenelle van Heerden | https://polyhaven.com/a/oak_veneer_01 | CC0 1.0 Universal | 1024x1024 | - | 132.8 |
| `public/assets/textures/oak/normal.jpg` | Texture (oak/normal.jpg) | `oak_veneer_01` | Jenelle van Heerden | https://polyhaven.com/a/oak_veneer_01 | CC0 1.0 Universal | 1024x1024 | - | 48.9 |
| `public/assets/textures/oak/orm.jpg` | Texture (oak/orm.jpg) | `oak_veneer_01` | Jenelle van Heerden | https://polyhaven.com/a/oak_veneer_01 | CC0 1.0 Universal | 1024x1024 | - | 238.5 |
| `public/assets/textures/quartz/diffuse.jpg` | Texture (quartz/diffuse.jpg) | `marble_01` | Rob Tuytel | https://polyhaven.com/a/marble_01 | CC0 1.0 Universal | 1024x1024 | - | 89.5 |
| `public/assets/textures/quartz/normal.jpg` | Texture (quartz/normal.jpg) | `marble_01` | Rob Tuytel | https://polyhaven.com/a/marble_01 | CC0 1.0 Universal | 1024x1024 | - | 14.7 |
| `public/assets/textures/quartz/orm.jpg` | Texture (quartz/orm.jpg) | `marble_01` | Rob Tuytel | https://polyhaven.com/a/marble_01 | CC0 1.0 Universal | 1024x1024 | - | 34.3 |
| `public/assets/textures/tile/diffuse.jpg` | Texture (tile/diffuse.jpg) | `long_white_tiles` | Jenelle van Heerden, Sergej Majboroda | https://polyhaven.com/a/long_white_tiles | CC0 1.0 Universal | 512x512 | - | 43.6 |
| `public/assets/textures/tile/normal.jpg` | Texture (tile/normal.jpg) | `long_white_tiles` | Jenelle van Heerden, Sergej Majboroda | https://polyhaven.com/a/long_white_tiles | CC0 1.0 Universal | 512x512 | - | 36 |
| `public/assets/textures/tile/orm.jpg` | Texture (tile/orm.jpg) | `long_white_tiles` | Jenelle van Heerden, Sergej Majboroda | https://polyhaven.com/a/long_white_tiles | CC0 1.0 Universal | 512x512 | - | 30.5 |
| `public/assets/textures/steel/diffuse.jpg` | Texture (steel/diffuse.jpg) | `metal_plate_02` | Rob Tuytel | https://polyhaven.com/a/metal_plate_02 | CC0 1.0 Universal | 512x512 | - | 47.2 |
| `public/assets/textures/steel/normal.jpg` | Texture (steel/normal.jpg) | `metal_plate_02` | Rob Tuytel | https://polyhaven.com/a/metal_plate_02 | CC0 1.0 Universal | 512x512 | - | 11.2 |
| `public/assets/textures/steel/orm.jpg` | Texture (steel/orm.jpg) | `metal_plate_02` | Rob Tuytel | https://polyhaven.com/a/metal_plate_02 | CC0 1.0 Universal | 512x512 | - | 68.8 |
| `public/assets/models/polyhaven/plate.glb` | Model (plate.glb) | `tea_set_01` | James Ray Cock, Rico Cilliers, Jurita Burger | https://polyhaven.com/a/tea_set_01 | CC0 1.0 Universal | textures 512x512 | 3168 | 145.4 |
| `public/assets/models/polyhaven/espresso_cup.glb` | Model (espresso_cup.glb) | `tea_set_01` | James Ray Cock, Rico Cilliers, Jurita Burger | https://polyhaven.com/a/tea_set_01 | CC0 1.0 Universal | textures 512x512 | 4156 | 159.5 |
| `public/assets/models/polyhaven/potted_plant.glb` | Model (potted_plant.glb) | `potted_plant_04` | James Ray Cock | https://polyhaven.com/a/potted_plant_04 | CC0 1.0 Universal | textures 512x512 | 4197 | 249.6 |
| `public/assets/models/polyhaven/glass_jar.glb` | Model (glass_jar.glb) | `chemistry_set` | Jiří Ptáček | https://polyhaven.com/a/chemistry_set | CC0 1.0 Universal | textures 512x512 | 1088 | 209 |

## Notas de optimización
- Texturas `oak` y `quartz` redimensionadas a `1024×1024`; `tile` y `steel` a `512×512`.
- Canales `orm.jpg` empaquetados explícitamente como `R=AO`, `G=Roughness`, `B=Metalness` (`0` para no-metales, `>=230` para acero).
- Modelos `.glb` centrados en `(0, 0)` con base en `Y = 0`, texturas embebidas redimensionadas a máx. `512×512` (JPEG q=82), geometría optimizada con `prune`, `dedup`, simplificación cuando aplica (<5,000 tris) y compresión `EXT_meshopt_compression` (`meshoptimizer`).


---

## Prioridad 2 — Modelos 3D propios creados en Blender 5.2.4 LTS (headless)
- Scripts reproducibles: `scripts/blender/build_croissants.py`, `scripts/blender/build_equipment.py`, `scripts/blender/build_tools_and_props.py`
- Licencia: Producción original del proyecto (sin restricciones de terceros).
- Archivos en `public/assets/models/blender/`: `croissant_hero.glb`, `croissant_lod1.glb`, `croissant_cut.glb`, `fillings.glb`, `display_case.glb`, `oven_convection.glb`, `oven_rapid.glb`, `oven_toaster.glb`, `microwave_trap.glb`, `cold_unit.glb`, `baking_tray.glb`, `cooling_rack.glb`, `tongs_and_stand.glb`, `serrated_knife.glb`, `spray_bottle.glb`, `probe_thermometer.glb`, `hygiene_and_waste.glb`, `cafe_counter_arch.glb`.

## Prioridad 3 — Personaje animado generado con Tripo 3D API v2
- Archivo: `public/assets/models/tripo/customer_animated.glb`
- Task ID: `bdda0595-7ab0-4d53-82fc-d4cc236c77fd` (rig `46e30004-a7cb-46e6-b1a2-60ecf8bfc59a`, retarget `preset:idle` `c7c49364-d733-4fa6-ae94-169c1c4d4875`)
- Créditos consumidos: **55 créditos** (presupuesto aprobado: 120 créditos).
- Optimización: texturas embebidas redimensionadas a `512×512`, `6,500` triángulos, esqueleto podado en Blender a **`20` huesos (`<= 25`)** manteniendo animación `idle`, compresión `EXT_meshopt_compression`, peso final `360 KB`.
