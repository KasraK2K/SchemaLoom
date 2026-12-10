import { reactConfig } from '@schemaloom/config/eslint/react';

export default [
  // Vendored as published by designpass.dev (MIT); only their imports and token names
  // were changed. jelly-button.tsx is our own adaptation and is linted.
  {
    ignores: [
      'src/designpass/magnet.tsx',
      'src/designpass/slide-toggle.tsx',
      'src/designpass/spring-select.tsx',
      'src/designpass/spring-accordion.tsx',
    ],
  },
  ...reactConfig({ tsconfigRootDir: import.meta.dirname }),
];
