import { fileURLToPath } from 'node:url';
const web = (p: string) => fileURLToPath(new URL(`../../web/node_modules/${p}`, import.meta.url));
// Le tournage réutilise le code du site : mêmes scènes, même marcheur, même carte.
export default { root: fileURLToPath(new URL('.', import.meta.url)), base: './', publicDir: false, resolve: { alias: [{ find: /^three$/, replacement: web('three/build/three.module.js') }, { find: /^three\/examples/, replacement: web('three/examples') }, { find: /^@fontsource/, replacement: web('@fontsource') }, { find: /^@fontsource-variable/, replacement: web('@fontsource-variable') }] }, build: { outDir: '../build/cinema', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 2000 } };
