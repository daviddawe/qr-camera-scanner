import { defineConfig } from 'vite';

// The demo, built the way an app would bundle the package: the worker and
// the ZXing WebAssembly are emitted as hashed files and served from the same
// origin. base './' so it works under any path (GitHub Pages: /<repo>/).
export default defineConfig({
    root: 'demo',
    base: './',
    build: {
        outDir: 'dist',
        emptyOutDir: true,
    },
    server: {
        host: true,
    },
});
