/*! Archie reader */
import{db as i,ma as e}from"./chunk-J33GWGSQ.js";import{c as o}from"./chunk-7NH3MYB6.js";o();function l({creator:t,created:n,modified:r}){return{names:(typeof t=="object"?[t.name??[]].flat():[]).map(s=>s.trim()).filter(Boolean),isFirstVersion:n!==void 0&&n===r}}function p(t){let n=(e(t)??"").split(`
`).map(i).find(Boolean)??"Note";return n.length>80?`${n.slice(0,77).trimEnd()}\u2026`:n}export{l as a,p as b};
