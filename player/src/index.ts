// sites type-check this package from their own tsconfig, so the virtual:lyrics declarations come along by reference
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./lyrics.d.ts" />

export { mount } from './mount'
export { default as App } from './App'
export type { Decoded, Site, Source } from './source'
export type { Profile } from './profile'
export type * from './lib/types'
