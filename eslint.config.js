import tseslint from 'typescript-eslint';

export default tseslint.config(
  // The evolution gate's modules are Life's, byte for byte: Life lints them.
  { ignores: ['coverage/', 'node_modules/', 'dist/', 'scripts/lib/evolution-*.cjs'] },
  ...tseslint.configs.recommended,
);
