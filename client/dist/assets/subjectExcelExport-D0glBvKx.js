import{i as e}from"./rolldown-runtime-aKtaBQYM.js";import{a as t}from"./index-BEECN_3o.js";import{t as n}from"./sweetalert2.all-52egNBBD.js";import{n as r}from"./exportToExcel-DMlIQe-z.js";var i=e(n(),1),a={theory:0,both:1,lab:2},o=new Set([`ENGAGE`,`LIB`,`REM`,`REMEDIAL`,`SL`]),s=new Set([`engage class`,`engage`,`library period`,`library`,`remedial class`,`remedial`,`self learning`]),c=e=>{let t=String(e?.short_code||``).trim().toUpperCase(),n=String(e?.full_name||e?.subject_name||``).trim().toLowerCase();return o.has(t)||s.has(n)},l=e=>String(e??``).replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`).replace(/'/g,`&#39;`),u=(e,t,n,r)=>{let i=``,a=`all`;if(e)try{let t=JSON.parse(e);t.program_name&&(i=t.program_name),t.semester&&(a=`sem:${t.semester}`)}catch{}else if(t&&t!==`all`){let e=n.find(e=>String(e.id)===String(t));if(e&&typeof r==`function`){let t=r(e);(t===`odd`||t===`even`)&&(a=t)}}return{defaultProgram:i,defaultSemesterMode:a}},d=e=>{let t=Number(e);return Number.isFinite(t)&&t>0?t:999},f=(e,t=`course_first`)=>[...e].sort((e,n)=>{let r=(e.department_code||e.department_name||``).toLowerCase(),i=(n.department_code||n.department_name||``).toLowerCase();if(r!==i)return r.localeCompare(i);let o=(e.program_name||``).toLowerCase(),s=(n.program_name||``).toLowerCase(),c=d(e.semester),l=d(n.semester);if(t===`semester_first`){if(c!==l)return c-l;if(o!==s)return o.localeCompare(s)}else{if(o!==s)return o.localeCompare(s);if(c!==l)return c-l}let u=+(Number(e.is_elective)===1),f=+(Number(n.is_elective)===1);if(u!==f)return u-f;let p=(e.full_name||e.subject_name||``).toLowerCase(),m=(n.full_name||n.subject_name||``).toLowerCase();return p===m?(a[String(e.subject_type||``).toLowerCase()]??9)-(a[String(n.subject_type||``).toLowerCase()]??9):p.localeCompare(m)}),p=async({departments:e=[],classes:n=[],sessions:a=[],deptFilter:o=``,classFilter:s=``,sessionFilter:d=``,typeFilter:p=``,searchTerm:m=``,isDeptLocked:h=!1,lockedDeptId:g=``,getSemesterTypeForSession:_})=>{let v=e.length===1?String(e[0].id):``,y=String(h?g||v||o||``:o||``),{defaultProgram:b,defaultSemesterMode:x}=u(s,d,a,_),S=Array.from(new Map(n.filter(e=>e.program_name).map(e=>[`${e.department_id}::${e.program_name}`,{department_id:String(e.department_id),program_name:e.program_name}])).values()).sort((e,t)=>e.program_name.localeCompare(t.program_name)),C=Math.max(8,...n.map(e=>Number(e.semester)||0).filter(e=>e>0&&e<=12)),w=[];for(let e=1;e<=C;e+=1){let t=Math.ceil(e/2);w.push({value:`sem:${e}`,label:`Semester ${e} (Year ${t})`})}let T=h?e.filter(e=>String(e.id)===String(y)).map(e=>`<option value="${l(e.id)}" selected>${l(e.short_code?`${e.short_code} - ${e.name}`:e.name)}</option>`).join(``)||`<option value="${l(y)}" selected>Current Department</option>`:[`<option value="" ${y===``?`selected`:``}>All Departments (Complete)</option>`,...e.map(e=>{let t=String(e.id)===y?`selected`:``,n=e.short_code?`${e.short_code} - ${e.name}`:e.name;return`<option value="${l(e.id)}" ${t}>${l(n)}</option>`})].join(``),E=`
        <div class="text-start" style="font-size:13px;">
            <div class="mb-2">
                <label class="form-label fw-semibold mb-1">Department Scope</label>
                <select id="swal-exp-dept" class="form-select form-select-sm" ${h?`disabled`:``}>
                    ${T}
                </select>
            </div>
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Semester / Year</label>
                    <select id="swal-exp-sem" class="form-select form-select-sm">
                        <option value="all" ${x===`all`?`selected`:``}>All Semesters (1 to ${C})</option>
                        <option value="odd" ${x===`odd`?`selected`:``}>Odd Semesters (1, 3, 5, 7)</option>
                        <option value="even" ${x===`even`?`selected`:``}>Even Semesters (2, 4, 6, 8)</option>
                        ${w.map(e=>`<option value="${e.value}" ${x===e.value?`selected`:``}>${l(e.label)}</option>`).join(``)}
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Course (Program)</label>
                    <select id="swal-exp-course" class="form-select form-select-sm">
                        <option value="">All Courses</option>
                    </select>
                </div>
            </div>
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Subject Type</label>
                    <select id="swal-exp-type" class="form-select form-select-sm">
                        <option value="" ${p?``:`selected`}>All Types</option>
                        <option value="theory" ${p===`theory`?`selected`:``}>Theory Only</option>
                        <option value="lab" ${p===`lab`?`selected`:``}>Lab Only</option>
                        <option value="both" ${p===`both`?`selected`:``}>Theory + Lab (Both)</option>
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Status</label>
                    <select id="swal-exp-status" class="form-select form-select-sm">
                        <option value="all" selected>All (Active &amp; Inactive)</option>
                        <option value="1">Active Only</option>
                        <option value="0">Inactive Only</option>
                    </select>
                </div>
            </div>
            <div class="mb-2">
                <label class="form-label fw-semibold mb-1">Arrange / Sort Order</label>
                <select id="swal-exp-sort" class="form-select form-select-sm">
                    <option value="course_first" selected>Dept &rarr; Course &rarr; Year / Semester (1st to Final) &rarr; Subject</option>
                    <option value="semester_first">Dept &rarr; Year / Semester (1st to Final) &rarr; Course &rarr; Subject</option>
                </select>
            </div>
            <div class="form-check mt-2">
                <input class="form-check-input" type="checkbox" id="swal-exp-search" ${m?`checked`:``} ${m?``:`disabled`}>
                <label class="form-check-label small text-muted" for="swal-exp-search">
                    ${m?`Apply current search filter ("${l(m)}")`:`Exports full matching list (not limited to 10 rows)`}
                </label>
            </div>
        </div>
    `,D=await i.default.fire({title:`Export Subjects Excel`,html:E,icon:`question`,showCancelButton:!0,confirmButtonColor:`#198754`,cancelButtonColor:`#6b7280`,confirmButtonText:`<i class="bi bi-file-earmark-excel me-1"></i> Download Excel`,cancelButtonText:`Cancel`,width:540,didOpen:()=>{let e=document.getElementById(`swal-exp-dept`),t=document.getElementById(`swal-exp-course`),n=n=>{let r=e?.value||``,i=S.filter(e=>!r||e.department_id===r),a=Array.from(new Set(i.map(e=>e.program_name)));t.innerHTML=`<option value="">All Courses</option>`+a.map(e=>`<option value="${l(e)}" ${e===n?`selected`:``}>${l(e)}</option>`).join(``)};n(b),e?.addEventListener(`change`,()=>n(``))},preConfirm:()=>({departmentId:document.getElementById(`swal-exp-dept`)?.value||``,semesterMode:document.getElementById(`swal-exp-sem`)?.value||`all`,programName:document.getElementById(`swal-exp-course`)?.value||``,subjectType:document.getElementById(`swal-exp-type`)?.value||``,status:document.getElementById(`swal-exp-status`)?.value||`all`,sortMode:document.getElementById(`swal-exp-sort`)?.value||`course_first`,useSearch:!!document.getElementById(`swal-exp-search`)?.checked})});if(!D.isConfirmed||!D.value)return;let O=D.value,k=new URLSearchParams;k.set(`page`,`1`),k.set(`limit`,`10000`),O.useSearch&&m&&k.set(`search`,m),O.departmentId&&k.set(`department_id`,O.departmentId),O.programName&&k.set(`program_name`,O.programName),O.subjectType&&k.set(`subject_type`,O.subjectType),(O.status===`1`||O.status===`0`)&&k.set(`is_active`,O.status),O.semesterMode===`odd`||O.semesterMode===`even`?(k.set(`semester_type`,O.semesterMode),d&&d!==`all`&&k.set(`session_id`,String(d))):O.semesterMode.startsWith(`sem:`)&&k.set(`semester`,O.semesterMode.replace(`sem:`,``)),i.default.fire({title:`Preparing Excel...`,text:`Fetching all matching subjects...`,allowOutsideClick:!1,didOpen:()=>i.default.showLoading()});try{let n=await t.get(`/subjects?${k.toString()}`);if(i.default.close(),!n.data?.success){i.default.fire(`Export Failed`,`Could not fetch subjects for export.`,`error`);return}let a=(n.data.data||[]).filter(e=>!c(e));if(a.length===0){i.default.fire(`No Subjects Found`,`No subjects match the selected export filters.`,`info`);return}let o=f(a,O.sortMode),s=e.find(e=>String(e.id)===String(O.departmentId));await r({filename:`Subjects_${s?(s.short_code||s.name).replace(/\s+/g,`_`):`All_Departments`}_${O.semesterMode===`all`?`All_Sem`:O.semesterMode.replace(`sem:`,`Sem_`)}`,sheetName:`Subjects`,excludeTitleAndNotes:!0,plainBody:!0,skipPreview:!0,columns:[{header:`Sr`,key:(e,t)=>t+1,align:`center`,type:`number`},{header:`Subject Name`,key:e=>e.full_name||e.subject_name||``},{header:`Short Name`,key:e=>e.short_code||``,align:`center`},{header:`Subject Code`,key:e=>e.subject_code||``,align:`center`},{header:`Department Code`,key:e=>e.department_code||e.department_name||``,align:`center`},{header:`Course`,key:e=>e.program_name||``},{header:`Type (theory/lab/both)`,key:e=>e.subject_type||``,align:`center`},{header:`Total Credits`,key:e=>Number(e.total_credits??Number(e.l_credit||0)+Number(e.t_credit||0)+Number(e.p_credit||0)),align:`center`,type:`number`},{header:`L`,key:e=>Number(e.l_credit??0),align:`center`,type:`number`},{header:`T`,key:e=>Number(e.t_credit??0),align:`center`,type:`number`},{header:`P`,key:e=>Number(e.p_credit??0),align:`center`,type:`number`},{header:`Semester`,key:e=>e.semester!==null&&e.semester!==void 0&&e.semester!==``?Number(e.semester):``,align:`center`,type:`number`},{header:`Is Elective`,key:e=>Number(e.is_elective)===1?`Yes`:`No`,align:`center`},{header:`Active/Inactive`,key:e=>Number(e.is_active)===1?`Active`:`Inactive`,align:`center`}],data:o})}catch(e){i.default.close(),console.error(`Subject Excel export failed:`,e),i.default.fire(`Export Error`,`Failed to export subjects to Excel.`,`error`)}};export{p as t};