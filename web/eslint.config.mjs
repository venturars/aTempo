import eslint from '@eslint/js'
import eslintConfigPrettier from 'eslint-config-prettier'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import { daisyClassRules } from '../ui/eslint/daisyClasses.mjs'

export default tseslint.config(
  {
    ignores: ['node_modules/**', 'dist/**', 'src/routeTree.gen.ts']
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.browser
      }
    }
  },
  daisyClassRules,
  eslintConfigPrettier
)
