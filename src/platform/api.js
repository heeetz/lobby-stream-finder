// One namespace for Firefox (`browser`) and Chrome (`chrome`). Both return promises in MV3.
export const ext = globalThis.browser ?? globalThis.chrome;
export const isFirefox = typeof globalThis.browser !== 'undefined' && !!globalThis.browser?.runtime?.getBrowserInfo;
