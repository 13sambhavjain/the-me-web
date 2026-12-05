# TRACE ROUTE

My portfolio, built as a circuit board you can drive around.

**Live:** [sambhavjain.dev](https://sambhavjain.dev) · **Plain one-page view:** [sambhavjain.dev/plain/](https://sambhavjain.dev/plain/)

Every chip on the board is a section of the portfolio: experience, projects, skills, education and contact. Drive the
probe buggy along the traces, dock at a chip, and its section opens. The same content is ordinary HTML on the page,
so it reads fine without the 3D world. `/plain/` is a zero-JavaScript, print-ready version for anyone in a hurry.

## Stack

- **Site:** Vite 8 and TypeScript (strict). The page is pre-rendered HTML, and the 3D world loads lazily after first paint.
- **3D world:** three.js for rendering and cannon-es for physics.
- **Content pipeline:** Python with uv, pydantic, Jinja2 and Pillow. It validates `content/content.json` and renders the
  HTML pages, the world data, the Open Graph image, icons, the sitemap and robots.txt.
- **Tests:** Vitest for the world layout and game logic, pytest for the pipeline and the privacy gate.

```
content/content.json ──► pipeline.build ──► site/index.html, site/plain/index.html,
   (validate → render → scan)               world-data.json, og.png, sitemap.xml …
                                                    │
                                            vite build ──► dist/ ──► pipeline.check_dist ──► deploy
```

## Run it

You need Node 24.11 or newer, and [uv](https://docs.astral.sh/uv/) (it installs Python 3.12 or newer for you).

```bash
npm ci
cp pipeline/denylist.example.txt pipeline/denylist.local.txt
npm run dev          # http://localhost:5173
npm test             # Vitest + pytest
npm run build        # dist/, then the privacy gate
```

`source scripts/env.sh` is optional. It keeps Node and the npm/uv caches inside the project folder (`.tools/`, `.cache/`).

**Controls:** WASD or the arrow keys drive, Space is the handbrake, and you can also hold the mouse to drive. R resets
the buggy, V switches the camera, H sounds the horn, T starts a race and G toggles game mode.

## Privacy gate

I work under an NDA, so the build is set up to fail rather than leak.

- **Deny-list.** The pipeline won't run without a local, git-ignored deny-list (`pipeline/denylist.local.txt`). It holds
  names that must never be published, such as an employer's clients, internal tools and colleagues, plus markers from my
  private notes. The list itself is never committed, because writing the names down here would leak them.
  `pipeline/denylist.example.txt` shows the format.
- **Allow-list schema.** `content/content.json` is validated by pydantic models that reject unknown keys, so a stray
  field copied from private notes fails the build.
- **Scan before writing.** Every rendered file is scanned against the deny-list before it is written to disk.
- **Scan after building.** After `vite build`, `pipeline.check_dist` scans every file in `dist/`, including text inside
  PDFs. It looks for deny-list terms, notes files and dev-only code. It also checks that every inline script matches a
  CSP hash in `site/public/_headers`.

## Layout

```
content/       content.json: all of the site's content
pipeline/      Python: schema, build, OG image, privacy gate, tests
templates/     Jinja2: the page, /plain/, 404, sitemap, robots.txt
site/src/      TypeScript: the HTML UI layer (ui/) and the 3D world (world/)
site/public/   static files and _headers (security headers and CSP for Cloudflare Pages)
```

## License

The code is [MIT](LICENSE). The personal content is not licensed for reuse: that means `content/content.json` and the
text and images generated from it. See [content/NOTICE.md](content/NOTICE.md). To build your own portfolio on this
engine, fork it and replace the content.
