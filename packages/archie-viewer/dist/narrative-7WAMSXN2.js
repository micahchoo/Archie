import{c as E,d as g,e as N}from"./chunk-XCVDGBLK.js";import{a as y,b as w}from"./chunk-CUJVVRCJ.js";import{da as k}from"./chunk-AMWVY3QJ.js";var z=`
  .nr-aside { display: flex; flex-direction: column; min-height: 100%; padding: var(--space-5); box-sizing: border-box; font-family: var(--font-body); color: var(--ink-paper-primary); }
  .nr-eyebrow { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; letter-spacing: .18em; text-transform: uppercase; color: var(--ink-paper-secondary); margin: 0 0 var(--space-2); }
  .nr-title { font-family: var(--font-display-2); font-weight: 400; font-size: 1.35rem; margin: 0 0 var(--space-4); }
  .nr-sections { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); flex: 1 1 auto; }
  .nr-sections > li { margin: 0; }
  .nr-sections button {
    display: block; width: 100%; text-align: left; cursor: pointer; font: inherit; color: inherit;
    padding: var(--space-3) var(--space-4); border: 1px solid var(--border-paper); border-left: 3px solid transparent;
    border-radius: var(--radius-sm); background: var(--surface-paper-card);
  }
  .nr-sections button:hover { background: var(--surface-paper-hover); }
  .nr-sections button[aria-current="true"] { border-left-color: var(--accent); background: var(--surface-paper-hover); }
  .nr-sections .nr-num { display: block; font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; letter-spacing: .16em; text-transform: uppercase; color: var(--ink-paper-secondary); margin-bottom: var(--space-2); }
  .nr-sections .nr-prose { font-size: .92rem; line-height: 1.6; }
  .nr-sections .nr-prose > :first-child { margin-top: 0; }
  .nr-sections .nr-prose > :last-child { margin-bottom: 0; }
  .nr-sections .nr-prose a { color: var(--accent-2-paper); }
  /* Collapsed rows keep the spine scannable: only the ACTIVE section shows its prose in full. */
  .nr-sections button:not([aria-current="true"]) .nr-prose { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--ink-paper-secondary); }
  .nr-foot { position: sticky; bottom: 0; margin: var(--space-5) calc(-1 * var(--space-5)) calc(-1 * var(--space-5)); padding: var(--space-3) var(--space-5) var(--space-4); display: flex; flex-direction: column; gap: var(--space-2); background: var(--surface-paper); border-top: 1px solid var(--border-canvas); }
  .nr-foot .nr-index { align-self: start; display: inline-flex; align-items: center; gap: var(--space-2); background: none; border: none; padding: var(--space-1) 0; cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: var(--ink-paper-secondary); }
  .nr-foot .nr-index:hover { color: var(--accent-2); }
  .nr-stepper { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-1); white-space: nowrap; }
  .nr-stepper :last-child { margin-left: auto; }
  .nr-stepper button { display: inline-flex; align-items: center; gap: var(--space-1); background: none; border: none; padding: var(--space-2) var(--space-1); cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .nr-stepper button:hover:not(:disabled) { color: var(--accent-2); }
  .nr-stepper button:disabled { opacity: .32; cursor: default; }
  .nr-pos { flex: 1 1 auto; text-align: center; font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-size: var(--text-ui-sm); color: var(--ink-paper-muted); }
  /* Stacked, the height is scarce: the foot is one row when its words fit. */
  @media (max-width: 720px) {
    .nr-aside { padding: var(--space-4); }
    .nr-title { margin-bottom: var(--space-3); }
    .nr-foot { flex-flow: row wrap; align-items: center; column-gap: var(--space-4); margin: var(--space-4) calc(-1 * var(--space-4)) calc(-1 * var(--space-4)); padding: var(--space-2) var(--space-4); }
    .nr-foot .nr-index { align-self: center; }
    .nr-stepper { flex: 1 1 auto; }
  }
`;function S(u,n){let e=u.ownerDocument,r=n.exhibit.sections,i=Math.min(Math.max(n.index,0),Math.max(r.length-1,0)),A=E(u,z,"data-archie-narrative"),a=e.createElement("div");a.className="nr-aside";let b=e.createElement("p");b.className="nr-eyebrow",b.textContent=`Narrative \xB7 ${r.length} ${r.length===1?"section":"sections"}`+(r.length>1?` \xB7 ${g(i,r.length,"Section")}`:"");let x=e.createElement("h1");x.className="nr-title",x.textContent=n.exhibit.title,a.append(b,x);let m=e.createElement("ol");m.className="nr-sections",m.setAttribute("aria-label","Sections"),r.forEach((p,l)=>{let d=e.createElement("li"),t=e.createElement("button");t.type="button",t.dataset.section=String(l),l===i&&t.setAttribute("aria-current","true");let v=e.createElement("span");v.className="nr-num",v.textContent=p.title;let f=e.createElement("div");f.className="nr-prose",f.append((n.resources??new y).html(e,k(p.prose??""))),t.append(v,f),t.addEventListener("click",()=>n.onactivate(l)),d.append(t),m.append(d)}),a.append(m);let s=e.createElement("nav");s.className="nr-foot",s.setAttribute("aria-label","Narrative");let c=e.createElement("button");if(c.type="button",c.className="nr-index",c.dataset.act="index",c.textContent="\u25A6 All items",c.addEventListener("click",()=>n.onindex()),s.append(c),r.length>1){let p=e.createElement("div");p.className="nr-stepper";let l=(t,v,f)=>{let o=e.createElement("button");return o.type="button",o.dataset.act=v,o.textContent=f,o.disabled=t<0||t>=r.length,o.disabled||o.addEventListener("click",()=>n.onactivate(t)),o},d=e.createElement("span");d.className="nr-pos",d.textContent=g(i,r.length,"Section"),p.append(l(i-1,"prev-section","\u2039 Prev"),d,l(i+1,"next-section","Next \u203A")),s.append(p)}a.append(s),u.append(a);let h=m.children[i];return h&&N(u,s,h),{destroy(){w(a),a.remove(),A.remove()}}}export{S as mountNarrative};
