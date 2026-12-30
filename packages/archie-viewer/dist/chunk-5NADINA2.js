/*! Archie reader */
import{Aa as l,la as r,zb as a}from"./chunk-HKEONPV2.js";import{c as i}from"./chunk-JY4YFJB4.js";i();function p(t){let{creator:n,created:e,modified:s}=t,o=(typeof n=="object"?[n.name??[]].flat():[]).map(f=>f.trim()).filter(Boolean).join(", ")||null;return{editor:o,writer:t[r]??(e!==void 0&&e===s?o:null)}}function u(t){let n=(l(t)??"").split(`
`).map(a).find(Boolean)??"Note";return n.length>80?`${n.slice(0,77).trimEnd()}\u2026`:n}export{p as a,u as b};
