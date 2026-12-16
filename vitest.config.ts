import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      setupFiles: ['./tests/ui/setup.ts'],
      include: ['tests/ui/**/*.test.tsx'],
      clearMocks: true,
      restoreMocks: true,
    },
  })
);
