import{i as e}from"./rolldown-runtime-aKtaBQYM.js";import{a as t,i as n,p as r,r as i,s as a}from"./index-DqT91NGK.js";import{t as o}from"./PageHeader-CMO0oEC1.js";import{o as s,r as c}from"./roomDisplayUtils-C-G58pZF.js";import{t as l}from"./InteractiveStatCard-C8_pgmsX.js";var u=e(r(),1),d=n(),f=e=>`${e.getFullYear()}-${String(e.getMonth()+1).padStart(2,`0`)}-${String(e.getDate()).padStart(2,`0`)}`,p=(e,t)=>e!=null&&t!=null&&Number(e)===Number(t),m=e=>{if(!e)return!1;let t=String(e.allocation_type||``).toLowerCase(),n=String(e.subject_type||``).toLowerCase();return t===`lab`||!!e.lab_group_id||n===`lab`||n===`practical`},h=e=>{if(!Array.isArray(e)||e.length===0)return[];let t=[...e].sort((e,t)=>(Number(e.slot_order)||0)-(Number(t.slot_order)||0)),n=[];for(let e of t){let t=n.find(t=>Number(t.slot_order)===Number(e.slot_order)&&Number(t.subject_id)===Number(e.subject_id)&&Number(t.room_id||0)===Number(e.room_id||0)&&!!t.is_on_leave==!!e.is_on_leave&&Number(t.replacement_teacher_id||0)===Number(e.replacement_teacher_id||0));if(t){let n=c(e);n&&!t._classLabels.includes(n)&&t._classLabels.push(n)}else{let t=c(e);n.push({...e,_classLabels:t?[t]:[],_startSlot:Number(e.slot_order)||null,_endSlot:Number(e.slot_order)||null,_endTime:e.end_time||e.start_time,_periodCount:1})}}let r=[];for(let e of n){let t=r[r.length-1],n=t&&m(t),i=m(e),a=!!(t?.lab_group_id&&e.lab_group_id&&t.lab_group_id===e.lab_group_id),o=n&&i&&Number(e._startSlot)===Number(t._endSlot)+1&&Number(e.subject_id)===Number(t.subject_id)&&Number(e.section_id)===Number(t.section_id)&&Number(e.room_id||0)===Number(t.room_id||0);t&&(a||o)&&!!t.is_on_leave==!!e.is_on_leave&&Number(t.replacement_teacher_id||0)===Number(e.replacement_teacher_id||0)?(t._endSlot=e._endSlot,t._endTime=e._endTime||t._endTime,t._periodCount+=1):r.push(e)}return r},g=()=>{let{user:e}=i(),[n,r]=(0,u.useState)({todaysClasses:[],tomorrowsClasses:[],activeSessionName:``}),[c,g]=(0,u.useState)(e?.teacher_id||null),[_,v]=(0,u.useState)(!0);(0,u.useEffect)(()=>{(async()=>{try{let n=e?.teacher_id||null;if(!n&&e?.username){let r=(await t.get(`/teachers?limit=1000`).catch(()=>({data:{success:!1}}))).data?.data||[],i=String(e.full_name||e.username).replace(/\s+/g,` `).trim().toLowerCase(),a=r.find(t=>String(t.full_name||``).replace(/\s+/g,` `).trim().toLowerCase()===i||e.mobile&&t.mobile&&String(t.mobile).trim()===String(e.mobile).trim());a&&(n=a.id)}g(n);let i=(await t.get(`/sessions`)).data.data?.find(e=>e.is_active),a=[],o=[],s=null,c=null;if(i){let e=new Date,r=new Date(e);r.setDate(r.getDate()+1);let l=f(e),u=f(r),[d,m]=await Promise.all([t.get(`/timetable/daily?session_id=${i.id}&date=${l}`).catch(()=>({data:{success:!1}})),t.get(`/timetable/daily?session_id=${i.id}&date=${u}`).catch(()=>({data:{success:!1}}))]);d.data.success&&(n&&(a=(d.data.data||[]).filter(e=>p(e.teacher_id,n)||p(e.replacement_teacher_id,n))),d.data.is_holiday&&(s=d.data.holiday)),m.data.success&&(n&&(o=(m.data.data||[]).filter(e=>p(e.teacher_id,n)||p(e.replacement_teacher_id,n))),m.data.is_holiday&&(c=m.data.holiday))}r({todaysClasses:a,tomorrowsClasses:o,todayHoliday:s,tomorrowHoliday:c,activeSessionName:i?.name||``})}catch(e){console.error(e)}finally{v(!1)}})()},[e]);let y=(e,t,n,r,i,a,o)=>{let l=h(e);return(0,d.jsxs)(`div`,{ref:o,className:`card shadow-sm rounded-4 overflow-hidden mb-4 faculty-section-card`,children:[(0,d.jsxs)(`div`,{className:`card-header py-3 px-4 d-flex flex-wrap justify-content-between align-items-center gap-2 faculty-section-header`,children:[(0,d.jsxs)(`div`,{className:`d-flex align-items-center gap-3`,children:[(0,d.jsx)(`span`,{className:`d-inline-flex align-items-center justify-content-center faculty-section-icon`,style:{background:i.gradient,boxShadow:`0 6px 16px ${i.shadow}`,color:`#ffffff`},children:(0,d.jsx)(`i`,{className:`bi ${r}`})}),(0,d.jsxs)(`div`,{children:[(0,d.jsx)(`h6`,{className:`mb-0 fw-bold text-dark`,children:t}),(0,d.jsx)(`small`,{className:`faculty-subtext`,children:l.length>0?`${l.length} session${l.length>1?`s`:``} (${e.length} period${e.length>1?`s`:``})`:`No active classes`})]})]}),n&&(0,d.jsx)(`span`,{className:`badge bg-light text-dark border px-3 py-2 fw-semibold`,style:{fontSize:`0.78rem`},children:n})]}),(0,d.jsx)(`div`,{className:`card-body p-0`,children:l.length>0?(0,d.jsx)(`div`,{className:`table-responsive`,children:(0,d.jsxs)(`table`,{className:`table table-bordered table-hover align-middle mb-0 faculty-dash-table`,children:[(0,d.jsx)(`thead`,{children:(0,d.jsxs)(`tr`,{children:[(0,d.jsx)(`th`,{style:{width:`90px`},className:`text-center`,children:`Period`}),(0,d.jsx)(`th`,{style:{width:`155px`},children:`Time Slot`}),(0,d.jsx)(`th`,{style:{minWidth:`185px`},children:`Class & Dept`}),(0,d.jsx)(`th`,{style:{minWidth:`240px`},children:`Subject`}),(0,d.jsx)(`th`,{style:{width:`165px`},className:`text-center`,children:`Room & Block`}),(0,d.jsx)(`th`,{style:{width:`170px`},className:`text-center`,children:`Status`})]})}),(0,d.jsx)(`tbody`,{children:l.map((e,t)=>{let n=p(e.replacement_teacher_id,c),r=e.is_on_leave&&p(e.teacher_id,c),i=m(e),a=Number(e.is_online)===1,o=e._startSlot?e._endSlot&&e._endSlot!==e._startSlot?`P${e._startSlot}–P${e._endSlot}`:`P${e._startSlot}`:`#${t+1}`,l=e.start_time?String(e.start_time).substring(0,5):`--:--`,u=e._endTime?String(e._endTime).substring(0,5):``,f=u&&u!==l?`${l} - ${u}`:l,h=e._classLabels.length>1?e._classLabels.join(` & `):e._classLabels[0]||e.program_name||`N/A`;return(0,d.jsxs)(`tr`,{className:i?`faculty-lab-row`:``,children:[(0,d.jsx)(`td`,{className:`text-center fw-bold`,children:(0,d.jsx)(`span`,{className:`badge rounded-pill px-2 py-1 ${i?`faculty-pill-lab`:`faculty-pill-theory`}`,children:o})}),(0,d.jsxs)(`td`,{className:`fw-bold text-primary text-nowrap`,children:[(0,d.jsx)(`i`,{className:`bi bi-clock me-1 faculty-subtext`,style:{fontSize:`0.82rem`}}),f]}),(0,d.jsxs)(`td`,{children:[(0,d.jsx)(`div`,{className:`fw-semibold text-dark`,children:h}),e.department_code&&(0,d.jsx)(`span`,{className:`badge bg-light text-dark border mt-1`,style:{fontSize:`0.68rem`},children:e.department_code})]}),(0,d.jsxs)(`td`,{children:[(0,d.jsxs)(`div`,{className:`fw-semibold text-dark d-flex flex-wrap align-items-center gap-2`,children:[(0,d.jsx)(`span`,{children:e.subject_name||e.subject_code}),(0,d.jsx)(`span`,{className:`badge px-2 py-1 ${i?`faculty-pill-lab`:`faculty-pill-theory`}`,style:{fontSize:`0.68rem`},children:i?`LAB`:`THEORY`}),a&&(0,d.jsxs)(`span`,{className:`badge bg-primary text-white`,style:{fontSize:`0.68rem`},children:[(0,d.jsx)(`i`,{className:`bi bi-wifi me-1`}),`ONLINE`]})]}),e.subject_code&&e.subject_name&&e.subject_code!==e.subject_name&&(0,d.jsx)(`div`,{className:`small text-muted mt-1`,children:e.subject_code})]}),(0,d.jsx)(`td`,{className:`text-center fw-semibold`,children:e.room_number?s(e):a?(0,d.jsx)(`span`,{className:`badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25`,children:`Online`}):(0,d.jsx)(`span`,{className:`text-muted`,children:`—`})}),(0,d.jsx)(`td`,{className:`text-center`,children:n?(0,d.jsxs)(`span`,{className:`badge bg-info text-dark px-2 py-1`,children:[`Substitute for `,e.teacher_name]}):r?e.replacement_teacher_name?(0,d.jsxs)(`span`,{className:`badge bg-warning text-dark px-2 py-1`,children:[`Engaged by `,e.replacement_teacher_name]}):(0,d.jsx)(`span`,{className:`badge bg-danger px-2 py-1`,children:`On Leave (No Sub)`}):(0,d.jsxs)(`span`,{className:`badge bg-success bg-opacity-10 text-success border border-success border-opacity-25 px-2 py-1`,children:[(0,d.jsx)(`i`,{className:`bi bi-check-circle-fill me-1`,style:{fontSize:`0.7rem`}}),`Regular`]})})]},`${e.id}_${t}`)})})]})}):(0,d.jsxs)(`div`,{className:`text-center py-5 text-muted px-3`,children:[(0,d.jsx)(`i`,{className:`bi bi-calendar-check fs-1 text-success opacity-50 mb-3 d-block`}),(0,d.jsx)(`p`,{className:`mb-0 fw-medium`,children:a})]})})]})},b=(0,u.useRef)(null),x=(0,u.useRef)(null);if(_)return(0,d.jsx)(`div`,{className:`text-center p-5`,children:(0,d.jsx)(`div`,{className:`spinner-border text-primary`})});let S=new Intl.DateTimeFormat(`en-IN`,{weekday:`long`,day:`2-digit`,month:`short`}).format(new Date),C=new Date;C.setDate(C.getDate()+1);let w=new Intl.DateTimeFormat(`en-IN`,{weekday:`long`,day:`2-digit`,month:`short`}).format(C),T=h(n.todaysClasses).length,E=h(n.tomorrowsClasses).length;return(0,d.jsxs)(`div`,{className:`faculty-dashboard-page`,children:[(0,d.jsx)(`style`,{children:`
                .faculty-dashboard-page .faculty-section-card {
                    border: 1px solid #cbd5e1;
                    background-color: #ffffff;
                }
                .faculty-dashboard-page .faculty-section-header {
                    background-color: #ffffff;
                    border-bottom: 2px solid #e2e8f0;
                }
                .faculty-dashboard-page .faculty-section-icon {
                    width: 40px;
                    height: 40px;
                    border-radius: 12px;
                    font-size: 1.05rem;
                    transition: transform 250ms ease;
                }
                .faculty-dashboard-page .faculty-section-header:hover .faculty-section-icon {
                    transform: scale(1.07) rotate(-3deg);
                }
                .faculty-dashboard-page .faculty-subtext {
                    color: #64748b;
                }
                .faculty-dashboard-page .faculty-pill-lab {
                    background-color: #ccfbf1;
                    color: #065f46;
                    border: 1px solid #14b8a6;
                }
                .faculty-dashboard-page .faculty-pill-theory {
                    background-color: #e0e7ff;
                    color: #3730a3;
                    border: 1px solid #a5b4fc;
                }
                .faculty-dash-table {
                    border-collapse: collapse !important;
                }
                .faculty-dash-table thead th {
                    background-color: #f1f5f9 !important;
                    color: #1e293b !important;
                    font-size: 0.78rem !important;
                    font-weight: 700 !important;
                    text-transform: uppercase;
                    letter-spacing: 0.04em;
                    border: 1px solid #cbd5e1 !important;
                    border-bottom: 2px solid #64748b !important;
                    padding: 12px 14px !important;
                }
                .faculty-dash-table tbody td {
                    border: 1px solid #cbd5e1 !important;
                    padding: 12px 14px !important;
                    vertical-align: middle;
                }
                .faculty-dash-table tbody tr.faculty-lab-row td {
                    background-color: #f0fdfa !important;
                }
                .faculty-dash-table tbody tr:hover td {
                    background-color: #f8fafc !important;
                }
                .faculty-dash-table tbody tr.faculty-lab-row:hover td {
                    background-color: #e6fffa !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-section-card {
                    border-color: var(--app-border) !important;
                    background-color: var(--app-surface) !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-section-header {
                    background-color: var(--app-surface) !important;
                    border-bottom-color: var(--app-border) !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-subtext {
                    color: #94a3b8 !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-pill-lab {
                    background-color: rgba(20, 184, 166, 0.22);
                    color: #5eead4;
                    border-color: rgba(45, 212, 191, 0.45);
                }
                [data-theme="dark"] .faculty-dashboard-page .faculty-pill-theory {
                    background-color: rgba(99, 102, 241, 0.22);
                    color: #c7d2fe;
                    border-color: rgba(129, 140, 248, 0.45);
                }
                [data-theme="dark"] .faculty-dash-table thead th {
                    background-color: #1a2235 !important;
                    color: #e2e8f0 !important;
                    border-color: rgba(148, 163, 184, 0.25) !important;
                    border-bottom-color: rgba(148, 163, 184, 0.45) !important;
                }
                [data-theme="dark"] .faculty-dash-table tbody td {
                    border-color: rgba(148, 163, 184, 0.22) !important;
                    background-color: #111827 !important;
                    color: #e2e8f0 !important;
                }
                [data-theme="dark"] .faculty-dash-table tbody tr.faculty-lab-row td {
                    background-color: rgba(20, 184, 166, 0.11) !important;
                }
                [data-theme="dark"] .faculty-dash-table tbody tr:hover td {
                    background-color: rgba(255, 255, 255, 0.04) !important;
                }
                [data-theme="dark"] .faculty-dash-table tbody tr.faculty-lab-row:hover td {
                    background-color: rgba(20, 184, 166, 0.19) !important;
                }
                [data-theme="dark"] .faculty-dashboard-page .badge.bg-warning {
                    color: #111827 !important;
                }
            `}),(0,d.jsx)(o,{title:e?.full_name||e?.name||e?.username,subtitle:(0,d.jsxs)(d.Fragment,{children:[(0,d.jsxs)(`span`,{className:`fw-semibold text-primary`,children:[`@`,e?.username]}),(0,d.jsx)(`span`,{className:`faculty-subtext ms-2`,children:`| Faculty Portal`}),n.activeSessionName&&(0,d.jsxs)(`span`,{className:`badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 ms-2`,children:[`Session: `,n.activeSessionName]})]}),icon:`bi-person-workspace`,rightContent:(0,d.jsxs)(`div`,{className:`d-flex flex-wrap gap-2`,children:[(0,d.jsxs)(a,{to:`/faculty/timetable`,className:`btn btn-outline-primary btn-sm fw-semibold`,children:[(0,d.jsx)(`i`,{className:`bi bi-calendar3 me-1`}),` Full Timetable`]}),(0,d.jsxs)(a,{to:`/faculty/leaves`,className:`btn btn-primary btn-sm fw-semibold`,children:[(0,d.jsx)(`i`,{className:`bi bi-calendar-minus me-1`}),` Apply Leave`]})]})}),(0,d.jsxs)(`div`,{className:`row g-3 mb-4`,children:[(0,d.jsx)(`div`,{className:`col-12 col-sm-6 col-lg-4`,children:(0,d.jsx)(l,{icon:`bi-calendar-day-fill`,label:`Today's Classes`,value:T,valueSuffix:`(${n.todaysClasses.length} periods)`,sub:n.todayHoliday?`Holiday: ${n.todayHoliday.name}`:`${S} • Click to view`,gradient:`linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)`,shadow:`rgba(99, 102, 241, 0.30)`,dotColor:n.todayHoliday?`#f59e0b`:`#818cf8`,onClick:()=>b.current?.scrollIntoView({behavior:`smooth`,block:`start`})})}),(0,d.jsx)(`div`,{className:`col-12 col-sm-6 col-lg-4`,children:(0,d.jsx)(l,{icon:`bi-calendar-plus-fill`,label:`Tomorrow's Classes`,value:E,valueSuffix:`(${n.tomorrowsClasses.length} periods)`,sub:n.tomorrowHoliday?`Holiday: ${n.tomorrowHoliday.name}`:`${w} • Click to view`,gradient:`linear-gradient(135deg, #14b8a6 0%, #2dd4bf 100%)`,shadow:`rgba(20, 184, 166, 0.30)`,dotColor:n.tomorrowHoliday?`#f59e0b`:`#2dd4bf`,onClick:()=>x.current?.scrollIntoView({behavior:`smooth`,block:`start`})})}),(0,d.jsx)(`div`,{className:`col-12 col-lg-4`,children:(0,d.jsx)(l,{icon:`bi-mortarboard-fill`,label:`Academic Session`,value:n.activeSessionName||`Current Session`,valueFontSize:`24px`,sub:`Active University Schedule`,gradient:`linear-gradient(135deg, #10b981 0%, #34d399 100%)`,shadow:`rgba(16, 185, 129, 0.30)`,dotColor:`var(--success)`})})]}),(0,d.jsxs)(`div`,{className:`row g-4`,children:[(0,d.jsx)(`div`,{className:`col-12`,children:y(n.todaysClasses,`My Classes Today`,S,`bi-calendar2-week-fill`,{gradient:`linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)`,shadow:`rgba(99, 102, 241, 0.30)`},n.todayHoliday?`Official Holiday: ${n.todayHoliday.name} (No classes scheduled today)`:`You have no classes scheduled for today.`,b)}),(0,d.jsx)(`div`,{className:`col-12`,children:y(n.tomorrowsClasses,`My Classes Tomorrow`,w,`bi-calendar2-event-fill`,{gradient:`linear-gradient(135deg, #14b8a6 0%, #2dd4bf 100%)`,shadow:`rgba(20, 184, 166, 0.30)`},n.tomorrowHoliday?`Official Holiday: ${n.tomorrowHoliday.name} (No classes scheduled tomorrow)`:`You have no classes scheduled for tomorrow.`,x)})]})]})};export{g as default};