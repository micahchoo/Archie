/*! Archie reader */
import{k as t,l as r,x as o}from"./chunk-HKEONPV2.js";import{c as a}from"./chunk-JY4YFJB4.js";a();function i(d){let l=t(null),n=t(!1),u;return{preload(){return u??=d().then(e=>{r(l,e.default,!0)}).catch(e=>{r(n,!0),console.error("Archie: a viewer component could not be loaded",e)})},get failed(){return o(n)},get current(){return this.preload(),o(l)}}}export{i as a};
