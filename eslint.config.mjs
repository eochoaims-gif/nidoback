import security from 'eslint-plugin-security';
import tseslint from 'typescript-eslint';

/** Análisis estático centrado en seguridad y errores reales; el estilo no se comprueba aquí. */
export default tseslint.config(
  { ignores: ['dist/**', 'dist-openapi/**', 'coverage/**', 'storage/**', 'src/generated/**', '**/*.mjs', '**/*.js'] },
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.base, security.configs.recommended],
    languageOptions: { parserOptions: { projectService: { allowDefaultProject: ['prisma.config.ts', 'scripts/*.ts'] }, tsconfigRootDir: import.meta.dirname } },
    rules: {
      'no-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/no-implied-eval': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
      '@typescript-eslint/no-explicit-any': 'error',
      // Marca casi cualquier `objeto[clave]`; con TypeScript estricto y DTO validados solo produce ruido.
      'security/detect-object-injection': 'off',
      'no-restricted-properties': ['error', { object: 'Math', property: 'random', message: 'Use node:crypto para valores no predecibles.' }],
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[property.name=/^\\$(query|execute)RawUnsafe$/]", message: 'SQL sin parametrizar: use $queryRaw`…`.' },
      ],
    },
  },
  // Scripts locales: las rutas y la contraseña las escribe quien los ejecuta, no un usuario remoto.
  // El disco local usa claves generadas por la API y comprueba que no salgan de su carpeta.
  {
    files: ['src/scripts/**/*.ts', 'scripts/**/*.ts', 'src/modules/storage/local-disk.storage.ts'],
    rules: { 'security/detect-non-literal-fs-filename': 'off', 'security/detect-possible-timing-attacks': 'off' },
  },
  {
    files: ['test/**/*.ts', '**/*.spec.ts'],
    rules: { 'security/detect-non-literal-fs-filename': 'off', 'security/detect-non-literal-regexp': 'off', '@typescript-eslint/no-explicit-any': 'off', 'no-restricted-syntax': 'off' },
  },
);
