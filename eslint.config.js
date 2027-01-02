// Run these correctness checks on both the React client and Node services.
export default [
  {
    files: ['**/*.js', '**/*.jsx', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-const-assign': 'error',
      'no-unreachable': 'error',
      'no-fallthrough': 'error',
      'no-async-promise-executor': 'error',
      'no-promise-executor-return': 'off',
      'no-unsafe-finally': 'error',
      'no-self-assign': 'error',
    },
  },
];
