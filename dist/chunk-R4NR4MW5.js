/*! Archie reader */
import{c as o}from"./chunk-JY4YFJB4.js";o();function l(e){return e.getRootNode().activeElement}function c(e){return e.composedPath()[0]??e.target}function i(e,r){let n=l(e);if(!r||n&&n!==document.body)return;let t=e.closest("[inert]")?e.closest("[inert]").parentElement.querySelector("main"):e;t&&(t.tabIndex=-1,t.focus({preventScroll:!0}))}export{l as a,c as b,i as c};
