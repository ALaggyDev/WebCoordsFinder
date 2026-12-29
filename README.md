# WebCoordsFinder

WebCoordsFinder is an online web editor for Minecraft texture rotation & block offset cracking! It allows users to easily label visible block texture variants in a screenshot to find the coordinates. Then, users can either run the scanner directly on the website or export a search config file for [CoordsFinder](https://github.com/ALaggyDev/CoordsFinder) to run on Nvidia GPU.

Update: WebCoordsFinder now supports both texture rotation AND block offset cracking! With block offset's [fast bit lifting algorithm](https://github.com/ALaggyDev/CoordsFinder/blob/main/docs/fast_bit_lifting.rs) by fanda857 and epic10l2, you can perform a full 60 million world search in less than 15 seconds!

Check out my video on YouTube!

Links:
- [Youtube Video](https://www.youtube.com/watch?v=gXTN9DD_Cp0)
- [CoordsFinder](https://github.com/ALaggyDev/CoordsFinder)
- [Colab Notebook](https://colab.research.google.com/drive/17qih1n6VpQx_77C2spIF-JOJp17y9Jt6?usp=sharing)

If you like this project, please star it on Github and share it with your friends!

If you want to include WebCoordsFinder in your own video/project, please credit me and my project as a gesture of kindness. Thank you!

## Development

```sh
npm install
npm run dev
```

## Validation

```sh
npm test
npm run lint
npm run build
```

## Features

- Local-first screenshot analysis: images and projects stay in the browser's IndexedDB and are never uploaded.
- Perspective-aware 3D mesh editor: draw a base grid, extrude connected faces, calibrate a shared camera view, and pan or zoom to inspect evidence.
- Explicit world orientation and anchor controls for reliable X/Y/Z offsets.
- Manual and batch face labeling with perspective-correct crops, bundled vanilla reference textures, semantic variants such as `90` and `180-mirror`, and grass-tint controls for supported blocks.
- Manual block-offset alignment with bundled decoration models, discrete XZ/XYZ offsets, and undoable placement. Requires a 3D camera and parity-consistent compass mapping; guessed cardinal directions are accepted. Measurements are saved in `.wcf` projects and used by the browser and native scanners.
- Reviewable automatic variant proposals, scored in a background worker; only confirmed evidence is used for searching or export.
- Search configuration for Vanilla, Sodium, and Bedrock Edition texture algorithms, inclusive bounds, quarter-turn directions, error tolerance, and scanner tile settings.
- Run a compatible parallel CoordsFinder search locally in a WebAssembly worker pool, with pause, stop, exact shard checkpoints, and resumable results.
- Choose legacy v1 `.conf` or schema v2 TOML/JSON export formats matching the current CoordsFinder schema; download or copy the exact configuration for the native CPU/CUDA scanner.
- Manage multiple local projects, import/export portable `.wcf` bundles, and start from bundled example projects.
- Installable offline PWA with bundled reference textures and scanner assets.





## Texture direction (optional)

Under **Geometry → World Orientation → Horizontal Orientation → Match texture**, you can lock North/East/South/West by matching a fixed top or bottom block texture (for example a crafting table top). The top edge of the reference texture is treated as North. Choosing a match updates world orientation the same way a confirmed horizontal arrow does; the most recent of arrows or texture match wins.

Use the texture picker to select and filter reference textures. **Auto Analyze** selects a matching direction locally when confidence meets the configured threshold; unclear matches leave the choice manual. **Use arrows** and **Match texture** are alternative methods for the same compass setting.

This module was contributed by **PedroJuan_1610**.

## Contributing

AI contributions are generally welcomed, as long as the following requirements are satisfied:
- A human must be in the loop to review and make changes before submitting, especially for UI code. The reason being that current-day AI can still make mistakes that are not easily caught by themselves. This is especially true for UI code, since current-day AI is not good at making good UI/UX designs.
- Try keeping the code clean and maintainable, to a reasonable degree achievable by current-day AI tools. Avoid unnecessary complexity or hard-to-follow optimizations if possible.
- For big changes, you may want to discuss with the creator first to avoid wasted effort.
