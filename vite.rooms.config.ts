import {defineConfig} from 'vite';
import {resolve} from 'node:path';

export default defineConfig({
    plugins: [{name: 'share-chat-build', enforce: 'pre', resolveId(id) {
        if (id === '../index') return {id: 'llm-ui-chat-entry', external: true};
    }}],
    build: {
    lib: {entry: resolve(__dirname, 'src/rooms.ts'), formats: ['es'], fileName: () => 'rooms.js'},
    emptyOutDir: false,
    rollupOptions: {external: ['@nestos/ui-common', '@nestos/mdxeditor'],
        output: {paths: {'llm-ui-chat-entry': './llm-ui.js'},
            assetFileNames: asset => asset.name?.endsWith('.css') ? 'rooms.css' : '[name][extname]'}},
}});
