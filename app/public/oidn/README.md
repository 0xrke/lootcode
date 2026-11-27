# OIDN weights (self-hosted)

Used by the path-traced still renderer (`src/lib/pt/tracer.js`, dev / offline only; photoreal plan WP5) through
`oidn-webgpu` + three-gpu-pathtracer's `OIDNDenoiser`.

| File | Use |
|---|---|
| `rt_hdr_alb_nrm.tza` | HDR beauty + albedo + normal aux buffers (default) |
| `rt_hdr.tza` | HDR beauty only (fallback weights) |

Source: https://github.com/pissang/oidn-webgpu/tree/main/weights (Intel Open Image Denoise `rt` weights,
Apache-2.0, https://github.com/OpenImageDenoise/oidn-weights). Fetched 2026-11-26, unmodified.
Nothing in the production UI loads these files.
