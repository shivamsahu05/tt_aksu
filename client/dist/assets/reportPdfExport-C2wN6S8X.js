import{i as e}from"./rolldown-runtime-aKtaBQYM.js";import{t}from"./html2canvas-CHtcIdO1.js";import{t as n}from"./jspdf.es.min-WP81hhR3.js";var r=e(t(),1),i=1720,a=1320,o=6,s=(e,t,n=`#0f172a`)=>{let r=String(e||``).trim().toUpperCase(),i=Math.max(1,Number(t)||1),a=i===1?34:i===2?64:Math.min(136,Math.max(74,i*18)),o=i===1?10:i===2?12.5:Math.min(16,Math.max(12,Math.round(a/Math.max(r.length*.72,4)))),s=document.createElement(`div`);s.dataset.verticalLabel=`1`,s.style.display=`flex`,s.style.alignItems=`center`,s.style.justifyContent=`center`,s.style.width=`28px`,s.style.height=`${a}px`,s.style.margin=`0 auto`,s.style.overflow=`visible`;let c=document.createElement(`span`);return c.textContent=r,c.style.display=`inline-block`,c.style.transform=`rotate(-90deg)`,c.style.transformOrigin=`center center`,c.style.whiteSpace=`nowrap`,c.style.fontWeight=`800`,c.style.fontSize=`${o}px`,c.style.letterSpacing=`1px`,c.style.color=n,c.style.lineHeight=`1`,s.appendChild(c),s},c=e=>{e.querySelectorAll(`td`).forEach(e=>{let t=Array.from(e.children).find(e=>e.style&&(e.style.writingMode||e.style.position===`sticky`));if(!t)return;let n=(t.textContent||``).trim();if(!n)return;let r=n.toUpperCase()===`LUNCH`?`#475569`:`#0f172a`,i=s(n,e.rowSpan||1,r);e.innerHTML=``,e.appendChild(i),e.style.verticalAlign=`middle`,e.style.textAlign=`center`,e.style.padding=`3px 2px`,e.style.width=`40px`,e.style.backgroundColor=`#f8fafc`})},l=e=>{e.querySelectorAll(`div`).forEach(e=>{if(e.style.display!==`grid`||!String(e.style.gridTemplateColumns||``).includes(`1fr 1fr`))return;let t=Array.from(e.children),n=document.createElement(`div`);if(n.style.display=`flex`,n.style.flexDirection=`column`,n.style.width=`100%`,n.style.height=`100%`,t.some(e=>e.dataset?.gridRow||e.style?.gridRow)){let r=new Map;t.forEach(e=>{let t=String(e.dataset?.gridRow||e.style?.gridRow||`1`).trim();r.has(t)||r.set(t,[]),r.get(t).push(e)}),Array.from(r.keys()).sort((e,t)=>Number(e)-Number(t)).forEach((e,t)=>{let i=r.get(e),a=i.filter(e=>String(e.style.gridColumn||``).replace(/\s+/g,``)===`1/-1`);if(a.length===i.length){a.forEach(e=>{e.style.gridColumn=``,e.style.gridRow=``,e.style.width=`100%`,t>0&&(e.style.borderTop=`1px solid #cbd5e1`),n.appendChild(e)});return}let o=document.createElement(`div`);o.style.display=`flex`,o.style.width=`100%`,o.style.alignItems=`stretch`,t>0&&(o.style.borderTop=`1px solid #cbd5e1`);let s=document.createElement(`div`);s.style.flex=`1 1 50%`,s.style.width=`50%`,s.style.display=`flex`,s.style.flexDirection=`column`,s.style.borderRight=`1px solid #94a3b8`;let c=document.createElement(`div`);c.style.flex=`1 1 50%`,c.style.width=`50%`,c.style.display=`flex`,c.style.flexDirection=`column`,i.forEach(e=>{let t=String(e.style.gridColumn||``).replace(/\s+/g,``);e.style.gridColumn=``,e.style.gridRow=``,t===`2`?c.appendChild(e):s.appendChild(e)}),o.appendChild(s),o.appendChild(c),n.appendChild(o)}),e.replaceWith(n);return}let r=[],i=[],a=()=>{if(r.length===0&&i.length===0)return;let e=document.createElement(`div`);e.style.display=`flex`,e.style.width=`100%`,e.style.alignItems=`stretch`;let t=document.createElement(`div`);t.style.flex=`1 1 50%`,t.style.width=`50%`,t.style.display=`flex`,t.style.flexDirection=`column`,t.style.borderRight=`1px solid #94a3b8`,r.forEach(e=>{e.style.gridColumn=``,t.appendChild(e)});let a=document.createElement(`div`);a.style.flex=`1 1 50%`,a.style.width=`50%`,a.style.display=`flex`,a.style.flexDirection=`column`,i.forEach(e=>{e.style.gridColumn=``,a.appendChild(e)}),e.appendChild(t),e.appendChild(a),n.appendChild(e),r=[],i=[]};t.forEach(e=>{let t=String(e.style.gridColumn||``).replace(/\s+/g,``);t===`1/-1`?(a(),e.style.gridColumn=``,e.style.width=`100%`,n.appendChild(e)):t===`2`?i.push(e):r.push(e)}),a(),e.replaceWith(n)})},u=e=>(c(e),l(e),e),d=async e=>{let t=Array.from(e.querySelectorAll(`img`));await Promise.all(t.map(e=>e.complete&&e.naturalWidth>0?Promise.resolve():new Promise(t=>{e.addEventListener(`load`,t,{once:!0}),e.addEventListener(`error`,t,{once:!0})})))},f=e=>{let t=Array.from(e.querySelectorAll(`:scope > tr`)),n=[],r=0;for(;r<t.length;){let e=t[r],i=[],a=0,o=1;if(Array.from(e.cells).forEach(e=>{let t=e.rowSpan||1,n=e.colSpan||1;t>1&&(o=Math.max(o,t),i.push({visualCol:a,template:e.cloneNode(!0)})),a+=n}),o>1){let e=t.slice(r,r+o);n.push({isDayBlock:!0,rows:e,rowSpanTemplates:i}),r+=o}else n.push({isDayBlock:!1,rows:[e],rowSpanTemplates:[]}),r+=1}return n},p=(e,t,n)=>{let r=e.rows.slice(t,n).map(e=>e.cloneNode(!0));if(r.length===0)return r;if(e.isDayBlock&&e.rowSpanTemplates.length>0){let n=r[0];if(t===0){let t=0,i=new Set(e.rowSpanTemplates.map(e=>e.visualCol));Array.from(n.cells).forEach(e=>{i.has(t)&&(e.rowSpan=r.length),t+=e.colSpan||1})}else[...e.rowSpanTemplates].sort((e,t)=>e.visualCol-t.visualCol).forEach(({visualCol:e,template:t})=>{let i=t.cloneNode(!0);i.rowSpan=r.length;let a=0,o=null;for(let t of Array.from(n.cells)){if(a>=e){o=t;break}a+=t.colSpan||1}n.insertBefore(i,o)}),n.classList.add(`day-divider-row`)}return r.forEach(e=>u(e)),r},m=(e,t,n,r)=>{let i=document.createElement(`div`);if(i.className=`pdf-page-chunk`,e){let t=e.cloneNode(!0);t.classList.remove(`d-none`,`d-print-flex`),t.classList.add(`d-flex`),t.style.marginBottom=`6px`;let n=t.querySelector(`img`);n&&(n.style.width=`56px`,n.style.height=`56px`);let r=t.querySelector(`h3`);r&&(r.style.fontSize=`16pt`);let a=t.querySelector(`h5`);a&&(a.style.fontSize=`12pt`),i.appendChild(t)}let a=document.createElement(`table`);a.className=n,a.classList.remove(`table`),r&&(a.style.cssText=r),a.style.width=`100%`,a.style.minWidth=`100%`,t&&a.appendChild(t.cloneNode(!0));let o=document.createElement(`tbody`);return a.appendChild(o),i.appendChild(a),{pageDiv:i,table:a,tbody:o}},h=()=>`
    .pdf-capture-stage {
        background: #ffffff;
        color: #0f172a;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    .pdf-capture-stage .pdf-page-chunk {
        background: #ffffff;
        padding: 4px 6px 8px 6px;
        width: 100%;
    }
    .pdf-capture-stage .report-table {
        width: 100% !important;
        min-width: 100% !important;
        border-collapse: collapse !important;
        border: 1.5px solid #334155 !important;
        margin-bottom: 6px !important;
        font-size: 11px !important;
    }
    .pdf-capture-stage .report-table th,
    .pdf-capture-stage .report-table td {
        padding: 2px 2px !important;
        border: 1px solid #64748b !important;
        vertical-align: middle !important;
        box-shadow: none !important;
    }
    .pdf-capture-stage .report-table td {
        color: #0f172a !important;
        --bs-table-bg: #ffffff;
        --bs-table-color: #0f172a;
    }
    .pdf-capture-stage .report-table th.bg-light,
    .pdf-capture-stage .report-table td.bg-light,
    .pdf-capture-stage .bg-light {
        background-color: #f8fafc !important;
        color: #0f172a !important;
    }
    .pdf-capture-stage .report-table thead th {
        border-top: 1.5px solid #334155 !important;
        border-bottom: 2px solid #0f172a !important;
        background-color: #f8fafc !important;
        color: #0f172a !important;
        box-shadow: none !important;
    }
    .pdf-capture-stage .report-table tbody tr.class-divider-row > td {
        border-bottom: 1.5px solid #334155 !important;
    }
    .pdf-capture-stage .report-table tbody tr.day-divider-row > td,
    .pdf-capture-stage .report-table tbody tr.day-divider-row > th {
        border-top: 2.5px solid #0f172a !important;
        box-shadow: none !important;
    }
    .pdf-capture-stage .report-table td > div:not(.empty-day-line):not([data-vertical-label="1"]) {
        min-height: 28px !important;
        padding-top: 2px !important;
        padding-bottom: 2px !important;
    }
    .pdf-capture-stage .report-table .slot-subject-text {
        font-size: 11.5px !important;
        line-height: 1.18 !important;
        white-space: nowrap !important;
        overflow: visible !important;
        text-overflow: clip !important;
    }
    .pdf-capture-stage .report-table .slot-meta-text {
        font-size: 10.5px !important;
        line-height: 1.15 !important;
        white-space: nowrap !important;
        overflow: visible !important;
        text-overflow: clip !important;
    }
    .pdf-capture-stage .report-table .slot-subject-text.lab-slot-text {
        font-size: 13px !important;
        font-weight: 800 !important;
    }
    .pdf-capture-stage .report-table .slot-meta-text.lab-slot-meta {
        font-size: 11.2px !important;
        font-weight: 700 !important;
    }
    .pdf-capture-stage .report-table td.empty-day-cell {
        background-color: #f1f5f9 !important;
        vertical-align: middle !important;
    }
    .pdf-capture-stage .report-table td.empty-day-cell .empty-day-line {
        width: 80% !important;
        height: 0 !important;
        min-height: 0 !important;
        padding: 0 !important;
        margin: 0 auto !important;
        border-top: 1.8px solid #64748b !important;
    }
`,g=async({printEl:e,orientation:t=`landscape`,fileName:s=`Timetable_Report.pdf`,onProgress:c})=>{if(!e)throw Error(`Print container is not mounted`);let l=Array.from(e.children).filter(e=>e.tagName===`DIV`&&e.querySelector(`.report-table`));if(l.length===0)throw Error(`No report tables found to export`);let u=new n({orientation:t,unit:`mm`,format:`a3`,compress:!0}),g=u.internal.pageSize.getWidth(),_=u.internal.pageSize.getHeight(),v=g-2*o,y=_-2*o,b=t===`portrait`?a:i,x=Math.floor(y/v*b),S=document.createElement(`div`);S.className=`pdf-capture-stage`,S.style.position=`fixed`,S.style.left=`-25000px`,S.style.top=`0`,S.style.width=`${b}px`,S.style.zIndex=`-1`;let C=document.createElement(`style`);C.textContent=h(),S.appendChild(C);let w=document.createElement(`div`);w.style.width=`100%`,S.appendChild(w),document.body.appendChild(S);let T=!0,E=0,D=async e=>{await d(e);let n=await(0,r.default)(e,{scale:2,useCORS:!0,backgroundColor:`#ffffff`,logging:!1,windowWidth:b});T||u.addPage(`a3`,t),T=!1,E+=1,c&&c(E);let i=n.toDataURL(`image/png`),a=Math.min(v/n.width,y/n.height),s=n.width*a,l=n.height*a,f=o+(v-s)/2;u.addImage(i,`PNG`,f,o,s,l,void 0,`FAST`)};try{for(let e of l){let t=e.querySelector(`.d-print-flex`),n=e.querySelector(`.report-scroll-container`),r=e.querySelector(`.report-table`);if(!r)continue;let i=r.querySelector(`thead`),a=r.querySelector(`tbody`);if(!a)continue;let o=n?Array.from(n.children).filter(e=>e!==r&&!e.classList.contains(`report-table`)):[],s=f(a),c=r.className,l=r.style.cssText,u=m(t,i,c,l);w.innerHTML=``,w.appendChild(u.pageDiv);let d=async()=>{u.tbody.children.length!==0&&(await D(u.pageDiv),u=m(t,i,c,l),w.innerHTML=``,w.appendChild(u.pageDiv))};for(let e of s){let t=p(e,0,e.rows.length);if(t.forEach(e=>u.tbody.appendChild(e)),u.pageDiv.scrollHeight<=x)continue;if(t.forEach(e=>e.remove()),u.tbody.children.length>0){if(await d(),t.forEach(e=>u.tbody.appendChild(e)),u.pageDiv.scrollHeight<=x)continue;t.forEach(e=>e.remove())}let n=0;for(;n<e.rows.length;){let t=n+1,r=p(e,n,t);for(r.forEach(e=>u.tbody.appendChild(e));t<e.rows.length;){let i=t+1,a=p(e,n,i);if(u.tbody.innerHTML=``,a.forEach(e=>u.tbody.appendChild(e)),u.pageDiv.scrollHeight>x){u.tbody.innerHTML=``,r.forEach(e=>u.tbody.appendChild(e));break}r=a,t=i}n=t,n<e.rows.length&&await d()}}let h=o.map(e=>e.cloneNode(!0));if(h.forEach(e=>u.pageDiv.appendChild(e)),u.pageDiv.scrollHeight<=x||u.tbody.children.length===0)await D(u.pageDiv);else{h.forEach(e=>e.remove()),await d();let e=m(t,null,c,l);e.table.remove(),h.forEach(t=>e.pageDiv.appendChild(t)),w.innerHTML=``,w.appendChild(e.pageDiv),await D(e.pageDiv)}}u.save(s)}finally{S.remove()}};export{g as t};