import { isAbsolute } from 'node:path';
import { build } from 'rolldown';
import { defineConfig, type Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const controls: Plugin = {
  name: 'nod-design-controls',
  apply: 'build',
  enforce: 'pre',
  async load(id) {
    if (!id.endsWith('/src/web/design/n8n.ts')) return;
    const { output } = await build({
      input: id,
      write: false,
      external: (name) =>
        !isAbsolute(name) && !name.startsWith('.') && name !== '@n8n/design-system',
      treeshake: {
        moduleSideEffects: 'no-external',
        propertyReadSideEffects: false,
        manualPureFunctions: ['markRaw'],
      },
    });
    if (output.length !== 1 || output[0].type !== 'chunk') {
      throw new Error('The n8n controls must build as one module.');
    }
    return output[0].code;
  },
};

function startupLimit(client: 'web' | 'desktop'): Plugin {
  const limit = client === 'web' ? 625_000 : 325_000;
  return {
    name: 'nod-startup-size',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = new Set<string>();
      for (const file of Object.values(bundle)) {
        if (file.type === 'chunk' && file.isEntry) files.add(file.fileName);
      }
      let bytes = 0;
      for (const name of files) {
        const file = bundle[name];
        if (file?.type !== 'chunk') continue;
        bytes += Buffer.byteLength(file.code);
        for (const dependency of file.imports) files.add(dependency);
      }
      if (bytes > limit)
        this.error(
          `The ${client} startup scripts use ${bytes} bytes. The limit is ${limit} bytes. Check the static imports.`,
        );
    },
  };
}

const treeshake = {
  manualPureFunctions: [
    'defineView',
    'asControl',
    'overlayRoot',
    'overlayPopup',
    'n8nIcon',
    'lucideIcon',
  ],
};

export default defineConfig(({ mode }) => {
  const desktop = mode === 'desktop';
  return {
    plugins: [controls, startupLimit(desktop ? 'desktop' : 'web'), !desktop && tailwindcss()],
    define: {
      __VUE_OPTIONS_API__: true,
      __VUE_PROD_DEVTOOLS__: false,
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
    },
    resolve: { tsconfigPaths: true },
    server: { host: '127.0.0.1', port: 4310, strictPort: true },
    build: {
      outDir: desktop ? 'dist/desktop-ui' : 'dist/web',
      emptyOutDir: true,
      rolldownOptions: {
        treeshake,
        output: desktop
          ? undefined
          : {
              codeSplitting: {
                groups: [
                  { name: 'vue', test: /node_modules[\\/](vue|@vue)[\\/]/ },
                  { name: 'floating-ui', test: /node_modules[\\/]@floating-ui[\\/]/ },
                  { name: 'editor', test: /node_modules[\\/](@tiptap|prosemirror-[^\\/]+)[\\/]/ },
                ],
              },
            },
      },
    },
  };
});
