import { defineConfig } from 'vitest/config'
import { lyrics } from './vite'

export default defineConfig({ plugins: [lyrics()] })
