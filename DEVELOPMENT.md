# Local Development

Quick setup for running Rackitect on your machine.

```bash
git clone https://github.com/lucacri/Rackitect.git
cd Rackitect
npm install
npm run dev
```

Vite will print the local URL, usually `http://localhost:5173/`.

## Production Build

```bash
npm run build
npm run preview
```

`npm run build` writes the production output to `dist/`. `npm run preview` serves that built output locally.

## Live-sync a plan file (dev only)

```bash
RACK_PLAN=/path/to/plan.json npm run dev
```

The page loads the layout from that file, reloads it within about a second when the file changes on disk, and writes your edits back (pretty-printed, sorted keys). If the file changed after the page last saw it, the file wins and the page reloads it. Not part of `npm run build`.
