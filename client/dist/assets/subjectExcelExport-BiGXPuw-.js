import{i as e}from"./rolldown-runtime-aKtaBQYM.js";import{a as t}from"./index-T1af_qTG.js";import{t as n}from"./sweetalert2.all-52egNBBD.js";import{n as r}from"./exportToExcel-TidotNdg.js";var i=e(n(),1),a={theory:0,both:1,lab:2},o=e=>String(e??``).replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`).replace(/'/g,`&#39;`),s=(e,t,n,r)=>{let i=``,a=`all`;if(e)try{let t=JSON.parse(e);t.program_name&&(i=t.program_name),t.semester&&(a=`sem:${t.semester}`)}catch{}else if(t&&t!==`all`){let e=n.find(e=>String(e.id)===String(t));if(e&&typeof r==`function`){let t=r(e);(t===`odd`||t===`even`)&&(a=t)}}return{defaultProgram:i,defaultSemesterMode:a}},c=e=>{let t=Number(e);return Number.isFinite(t)&&t>0?t:999},l=(e,t=`course_first`)=>[...e].sort((e,n)=>{let r=(e.department_code||e.department_name||``).toLowerCase(),i=(n.department_code||n.department_name||``).toLowerCase();if(r!==i)return r.localeCompare(i);let o=(e.program_name||``).toLowerCase(),s=(n.program_name||``).toLowerCase(),l=c(e.semester),u=c(n.semester);if(t===`semester_first`){if(l!==u)return l-u;if(o!==s)return o.localeCompare(s)}else{if(o!==s)return o.localeCompare(s);if(l!==u)return l-u}let d=+(Number(e.is_elective)===1),f=+(Number(n.is_elective)===1);if(d!==f)return d-f;let p=(e.full_name||e.subject_name||``).toLowerCase(),m=(n.full_name||n.subject_name||``).toLowerCase();return p===m?(a[String(e.subject_type||``).toLowerCase()]??9)-(a[String(n.subject_type||``).toLowerCase()]??9):p.localeCompare(m)}),u=async({departments:e=[],classes:n=[],sessions:a=[],deptFilter:c=``,classFilter:u=``,sessionFilter:d=``,typeFilter:f=``,searchTerm:p=``,isDeptLocked:m=!1,lockedDeptId:h=``,getSemesterTypeForSession:g})=>{let _=e.length===1?String(e[0].id):``,v=String(m?h||_||c||``:c||``),{defaultProgram:y,defaultSemesterMode:b}=s(u,d,a,g),x=Array.from(new Map(n.filter(e=>e.program_name).map(e=>[`${e.department_id}::${e.program_name}`,{department_id:String(e.department_id),program_name:e.program_name}])).values()).sort((e,t)=>e.program_name.localeCompare(t.program_name)),S=Math.max(8,...n.map(e=>Number(e.semester)||0).filter(e=>e>0&&e<=12)),C=[];for(let e=1;e<=S;e+=1){let t=Math.ceil(e/2);C.push({value:`sem:${e}`,label:`Semester ${e} (Year ${t})`})}let w=m?e.filter(e=>String(e.id)===String(v)).map(e=>`<option value="${o(e.id)}" selected>${o(e.short_code?`${e.short_code} - ${e.name}`:e.name)}</option>`).join(``)||`<option value="${o(v)}" selected>Current Department</option>`:[`<option value="" ${v===``?`selected`:``}>All Departments (Complete)</option>`,...e.map(e=>{let t=String(e.id)===v?`selected`:``,n=e.short_code?`${e.short_code} - ${e.name}`:e.name;return`<option value="${o(e.id)}" ${t}>${o(n)}</option>`})].join(``),T=`
        <div class="text-start" style="font-size:13px;">
            <div class="mb-2">
                <label class="form-label fw-semibold mb-1">Department Scope</label>
                <select id="swal-exp-dept" class="form-select form-select-sm" ${m?`disabled`:``}>
                    ${w}
                </select>
            </div>
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Semester / Year</label>
                    <select id="swal-exp-sem" class="form-select form-select-sm">
                        <option value="all" ${b===`all`?`selected`:``}>All Semesters (1 to ${S})</option>
                        <option value="odd" ${b===`odd`?`selected`:``}>Odd Semesters (1, 3, 5, 7)</option>
                        <option value="even" ${b===`even`?`selected`:``}>Even Semesters (2, 4, 6, 8)</option>
                        ${C.map(e=>`<option value="${e.value}" ${b===e.value?`selected`:``}>${o(e.label)}</option>`).join(``)}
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
                        <option value="" ${f?``:`selected`}>All Types</option>
                        <option value="theory" ${f===`theory`?`selected`:``}>Theory Only</option>
                        <option value="lab" ${f===`lab`?`selected`:``}>Lab Only</option>
                        <option value="both" ${f===`both`?`selected`:``}>Theory + Lab (Both)</option>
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
                <input class="form-check-input" type="checkbox" id="swal-exp-search" ${p?`checked`:``} ${p?``:`disabled`}>
                <label class="form-check-label small text-muted" for="swal-exp-search">
                    ${p?`Apply current search filter ("${o(p)}")`:`Exports full matching list (not limited to 10 rows)`}
                </label>
            </div>
        </div>
    `,E=await i.default.fire({title:`Export Subjects Excel`,html:T,icon:`question`,showCancelButton:!0,confirmButtonColor:`#198754`,cancelButtonColor:`#6b7280`,confirmButtonText:`<i class="bi bi-file-earmark-excel me-1"></i> Download Excel`,cancelButtonText:`Cancel`,width:540,didOpen:()=>{let e=document.getElementById(`swal-exp-dept`),t=document.getElementById(`swal-exp-course`),n=n=>{let r=e?.value||``,i=x.filter(e=>!r||e.department_id===r),a=Array.from(new Set(i.map(e=>e.program_name)));t.innerHTML=`<option value="">All Courses</option>`+a.map(e=>`<option value="${o(e)}" ${e===n?`selected`:``}>${o(e)}</option>`).join(``)};n(y),e?.addEventListener(`change`,()=>n(``))},preConfirm:()=>({departmentId:document.getElementById(`swal-exp-dept`)?.value||``,semesterMode:document.getElementById(`swal-exp-sem`)?.value||`all`,programName:document.getElementById(`swal-exp-course`)?.value||``,subjectType:document.getElementById(`swal-exp-type`)?.value||``,status:document.getElementById(`swal-exp-status`)?.value||`all`,sortMode:document.getElementById(`swal-exp-sort`)?.value||`course_first`,useSearch:!!document.getElementById(`swal-exp-search`)?.checked})});if(!E.isConfirmed||!E.value)return;let D=E.value,O=new URLSearchParams;O.set(`page`,`1`),O.set(`limit`,`10000`),D.useSearch&&p&&O.set(`search`,p),D.departmentId&&O.set(`department_id`,D.departmentId),D.programName&&O.set(`program_name`,D.programName),D.subjectType&&O.set(`subject_type`,D.subjectType),(D.status===`1`||D.status===`0`)&&O.set(`is_active`,D.status),D.semesterMode===`odd`||D.semesterMode===`even`?(O.set(`semester_type`,D.semesterMode),d&&d!==`all`&&O.set(`session_id`,String(d))):D.semesterMode.startsWith(`sem:`)&&O.set(`semester`,D.semesterMode.replace(`sem:`,``)),i.default.fire({title:`Preparing Excel...`,text:`Fetching all matching subjects...`,allowOutsideClick:!1,didOpen:()=>i.default.showLoading()});try{let n=await t.get(`/subjects?${O.toString()}`);if(i.default.close(),!n.data?.success){i.default.fire(`Export Failed`,`Could not fetch subjects for export.`,`error`);return}let a=n.data.data||[];if(a.length===0){i.default.fire(`No Subjects Found`,`No subjects match the selected export filters.`,`info`);return}let o=l(a,D.sortMode),s=e.find(e=>String(e.id)===String(D.departmentId));await r({filename:`Subjects_${s?(s.short_code||s.name).replace(/\s+/g,`_`):`All_Departments`}_${D.semesterMode===`all`?`All_Sem`:D.semesterMode.replace(`sem:`,`Sem_`)}`,sheetName:`Subjects`,excludeTitleAndNotes:!0,plainBody:!0,skipPreview:!0,columns:[{header:`Sr`,key:(e,t)=>t+1,align:`center`,type:`number`},{header:`Subject Name`,key:e=>e.full_name||e.subject_name||``},{header:`Short Name`,key:e=>e.short_code||``,align:`center`},{header:`Subject Code`,key:e=>e.subject_code||``,align:`center`},{header:`Department Code`,key:e=>e.department_code||e.department_name||``,align:`center`},{header:`Course`,key:e=>e.program_name||``},{header:`Type (theory/lab/both)`,key:e=>e.subject_type||``,align:`center`},{header:`Total Credits`,key:e=>Number(e.total_credits??Number(e.l_credit||0)+Number(e.t_credit||0)+Number(e.p_credit||0)),align:`center`,type:`number`},{header:`L`,key:e=>Number(e.l_credit??0),align:`center`,type:`number`},{header:`T`,key:e=>Number(e.t_credit??0),align:`center`,type:`number`},{header:`P`,key:e=>Number(e.p_credit??0),align:`center`,type:`number`},{header:`Semester`,key:e=>e.semester!==null&&e.semester!==void 0&&e.semester!==``?Number(e.semester):``,align:`center`,type:`number`},{header:`Is Elective`,key:e=>Number(e.is_elective)===1?`Yes`:`No`,align:`center`},{header:`Active/Inactive`,key:e=>Number(e.is_active)===1?`Active`:`Inactive`,align:`center`}],data:o})}catch(e){i.default.close(),console.error(`Subject Excel export failed:`,e),i.default.fire(`Export Error`,`Failed to export subjects to Excel.`,`error`)}};export{u as t};