/*! Archie reader */
import{k as t,l as r,x as o}from"./chunk-BMDOJYQ3.js";import{c as u}from"./chunk-JY4YFJB4.js";u();function c(d){let l=t(null),a=t(!1),n=!1;return{preload(){n||(n=!0,d().then(e=>{r(l,e.default,!0)}).catch(e=>{r(a,!0),console.error("Archie: a viewer component could not be loaded",e)}))},get failed(){return o(a)},get current(){return this.preload(),o(l)}}}export{c as a};
