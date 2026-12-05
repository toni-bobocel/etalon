import { defineConfig } from 'vite'

// BASE is set by the Pages workflow; locally the site runs from the root.
export default defineConfig({
  base: process.env.BASE ?? '/',
  server: { port: 5181, fs: { allow: ['../..'] } },
})
