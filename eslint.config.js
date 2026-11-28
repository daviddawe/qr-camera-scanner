import js from '@eslint/js';
import globals from 'globals';

export default [
    { ignores: ['node_modules/', 'demo/dist/'] },
    js.configs.recommended,
    {
        files: ['src/**/*.js', 'demo/**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: { ...globals.browser },
        },
    },
    {
        files: ['src/decode-worker.js'],
        languageOptions: { globals: { ...globals.worker } },
    },
    {
        files: ['test/**/*.js', 'scripts/**/*.mjs', '*.config.js', 'demo/vite.config.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: { ...globals.node },
        },
    },
    {
        rules: {
            // `== null` covers null and undefined on purpose; everything else is strict.
            eqeqeq: ['error', 'always', { null: 'ignore' }],
            // One-line guard clauses are fine; anything spanning lines gets braces.
            curly: ['error', 'multi-line', 'consistent'],
            'no-var': 'error',
            'prefer-const': 'error',
            'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
        },
    },
    {
        // The library itself never logs; errors go to onError.
        files: ['src/**/*.js'],
        rules: { 'no-console': 'error' },
    },
];
