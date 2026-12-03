// Build used by tools/pack_house.py: everything in one JS file, so it can be inlined into a single HTML page.
export default { base: './', publicDir: false, build: { outDir: 'dist-pack', modulePreload: false, chunkSizeWarningLimit: 2000 } };
