import { resolve } from 'node:path';
import type { StorybookConfig } from '@storybook/react-vite';
import { mergeConfig } from 'vite';

const config: StorybookConfig = {
  "stories": [
    "../src/**/*.mdx",
    "../src/**/*.stories.@(js|jsx|mjs|ts|tsx)"
  ],
  "addons": ["@storybook/addon-docs", "@storybook/addon-themes"],
  "framework": "@storybook/react-vite",
  // Las hojas y las fuentes están en ui/src/styles, fuera de esta carpeta:
  // el servidor de desarrollo tiene que poder servirlas.
  viteFinal: (viteConfig) =>
    mergeConfig(viteConfig, {
      server: { fs: { allow: [resolve(import.meta.dirname, '../../..')] } }
    })
};
export default config;
